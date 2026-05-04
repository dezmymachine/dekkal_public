import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, MapContainer, Rectangle, TileLayer, Tooltip, useMapEvents } from "react-leaflet";
import type { LatLngExpression } from "leaflet";
import { Brain, Gauge } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getHealth, getLlmStatus, normalizeUnknownError, scoreLocation } from "@/api";
import { DAKAR_BOUNDS, DAKAR_CENTER, riskColors } from "@/lib/constants";
import { sampleScore } from "@/sample";
import type { ApiErrorState, HealthResponse, LLMStatusResponse, RiskLevel, ScoreRequest, ScoreResponse } from "@/types";

type FinalDecision = "accepted" | "referred" | "inspection_requested" | "declined" | "priced_up";

interface CaseRecord {
  id: string;
  location: string;
  score: number;
  riskLevel: RiskLevel;
  finalDecision: FinalDecision;
}

interface BatchRow {
  id: string;
  label: string;
  request: ScoreRequest;
  status: "pending" | "scoring" | "complete" | "failed";
  result?: ScoreResponse;
  error?: string;
}

const finalDecisionLabels: Record<FinalDecision, string> = {
  accepted: "Accept",
  referred: "Refer",
  inspection_requested: "Request inspection",
  declined: "Decline",
  priced_up: "Price up",
};

function validateInput(address: string, lat: string, lon: string): ScoreRequest | ApiErrorState {
  const trimmedAddress = address.trim();
  const hasLatLon = lat.trim() !== "" || lon.trim() !== "";
  if (trimmedAddress && !hasLatLon) return { address: trimmedAddress };
  if (lat.trim() === "" || lon.trim() === "") {
    return { title: "Missing location", message: "Enter an address or both latitude and longitude." };
  }
  const parsedLat = Number(lat);
  const parsedLon = Number(lon);
  if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLon)) {
    return { title: "Invalid coordinates", message: "Latitude and longitude must be valid numbers." };
  }
  return { lat: parsedLat, lon: parsedLon };
}

function makeSampleResult(request?: ScoreRequest, index = 0): ScoreResponse {
  const levels: RiskLevel[] = ["Low", "Moderate", "High", "Extreme"];
  const level = levels[index % levels.length];
  const scoreByLevel: Record<RiskLevel, number> = { Low: 24, Moderate: 48, High: 68, Extreme: 86 };
  return {
    ...sampleScore,
    location: {
      lat: request?.lat ?? sampleScore.location.lat + index * 0.004,
      lon: request?.lon ?? sampleScore.location.lon + index * 0.004,
      address_normalized: request?.address ?? `Portfolio location ${index + 1}, Dakar`,
    },
    score: scoreByLevel[level],
    risk_level: level,
    decision_support: {
      action:
        level === "Low"
          ? "standard_underwriting"
          : level === "Moderate"
            ? "file_review"
            : level === "High"
              ? "field_verification_recommended"
              : "mandatory_human_decision",
      label:
        level === "Low"
          ? "Standard underwriting"
          : level === "Moderate"
            ? "File review recommended"
            : level === "High"
              ? "Field verification advised"
              : "Mandatory human decision required",
    },
  };
}

function parseCsvRows(text: string): BatchRow[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((header) => header.trim().toLowerCase());
  return lines.slice(1).map((line, index) => {
    const values = line.split(",").map((value) => value.trim());
    const row = Object.fromEntries(headers.map((header, headerIndex) => [header, values[headerIndex] ?? ""]));
    const address = row.address || row.location || row.site;
    const lat = Number(row.lat || row.latitude);
    const lon = Number(row.lon || row.lng || row.longitude);
    return {
      id: `${Date.now()}-${index}`,
      label: address || `${lat}, ${lon}`,
      request: address ? { address } : { lat, lon },
      status: "pending",
    };
  });
}

function escapeCsv(value: unknown) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function exportTextFile(filename: string, content: string, type = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function riskPillClass(level: RiskLevel) {
  const classes: Record<RiskLevel, string> = {
    Low: "bg-emerald-100 text-emerald-800",
    Moderate: "bg-amber-100 text-amber-800",
    High: "bg-orange-100 text-orange-800",
    Extreme: "bg-red-100 text-red-800",
  };
  return classes[level];
}

function impactClass(impact: string) {
  if (impact.toLowerCase() === "high") return "bg-red-100 text-red-800";
  if (impact.toLowerCase() === "medium") return "bg-amber-100 text-amber-800";
  return "bg-emerald-100 text-emerald-800";
}

function scoreDegrees(score: number) {
  return Math.max(0, Math.min(100, score)) * 3.6;
}

function MapClickHandler({ onPick }: { onPick: (lat: number, lon: number) => void }) {
  useMapEvents({
    click(event) {
      onPick(Number(event.latlng.lat.toFixed(6)), Number(event.latlng.lng.toFixed(6)));
    },
  });
  return null;
}

function HealthBadge({ health }: { health: HealthResponse | null }) {
  const online = health?.status === "ok";
  return (
    <div className="flex w-full items-center gap-3 rounded-full border border-slate-200 bg-white px-4 py-2 sm:w-auto">
      <span className={`h-2.5 w-2.5 rounded-full ${online ? "bg-emerald-600" : "bg-amber-600"}`} />
      <div>
        <strong className="block text-sm text-ink">{online ? "API online" : "API unavailable"}</strong>
        <small className="block text-xs text-slate-500">{online ? `${health.service} ${health.version}` : "Sample mode available"}</small>
      </div>
    </div>
  );
}

function LlmStatusBadge({ status }: { status: LLMStatusResponse | null }) {
  const online = Boolean(status?.gemini_configured);
  return (
    <div className="flex w-full items-center gap-3 rounded-full border border-slate-200 bg-white px-4 py-2 sm:w-auto">
      <span className={`h-2.5 w-2.5 rounded-full ${online ? "bg-emerald-600" : "bg-slate-400"}`} />
      <div>
        <strong className="block text-sm text-ink">{online ? "Gemini ready" : "LLM unavailable"}</strong>
        <small className="block text-xs text-slate-500">
          {status ? `${status.llm_provider} · ${status.gemini_models.llm}` : "Checking LLM status"}
        </small>
      </div>
    </div>
  );
}

function ComponentBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between text-sm">
        <span className="text-slate-600">{label}</span>
        <strong className="text-ink">{value.toFixed(1)}</strong>
      </div>
      <div className="h-2 rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-mercury-blue" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
    </div>
  );
}

export function UnderwritingDashboardPage() {
  const [address, setAddress] = useState("Pikine Technopole, Dakar");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [result, setResult] = useState<ScoreResponse | null>(null);
  const [error, setError] = useState<ApiErrorState | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [llmStatus, setLlmStatus] = useState<LLMStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [sampleMode, setSampleMode] = useState(false);
  const [finalDecision, setFinalDecision] = useState<FinalDecision>("referred");
  const [notes, setNotes] = useState("");
  const [savedCases, setSavedCases] = useState<CaseRecord[]>([]);
  const [batchRows, setBatchRows] = useState<BatchRow[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);
  const batchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth(null));
    getLlmStatus().then(setLlmStatus).catch(() => setLlmStatus(null));
  }, []);

  const markerPosition = useMemo<LatLngExpression | null>(() => (
    result ? [result.location.lat, result.location.lon] : null
  ), [result]);

  async function submitScore(requestOverride?: ScoreRequest) {
    setError(null);
    setLoading(true);
    try {
      if (sampleMode) {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        setResult(makeSampleResult(requestOverride, 2));
        return;
      }
      const request = requestOverride ?? validateInput(address, lat, lon);
      if ("title" in request) {
        setError(request);
        return;
      }
      const response = await scoreLocation(request);
      setResult(response);
      setFinalDecision(response.decision_support.action === "standard_underwriting" ? "accepted" : response.decision_support.action === "field_verification_recommended" ? "inspection_requested" : "referred");
    } catch (caught) {
      setError(normalizeUnknownError(caught));
    } finally {
      setLoading(false);
    }
  }

  function saveCase() {
    if (!result) return;
    setSavedCases((current) => [
      {
        id: crypto.randomUUID(),
        location: result.location.address_normalized,
        score: result.score,
        riskLevel: result.risk_level,
        finalDecision,
      },
      ...current,
    ]);
  }

  function exportCurrentReport() {
    if (!result) return;
    exportTextFile(`dekkal-risk-report-${Date.now()}.txt`, [
      "Dëkkal Underwriting Risk Report",
      `Generated: ${new Date().toISOString()}`,
      "",
      `Location: ${result.location.address_normalized}`,
      `Score: ${result.score}/100`,
      `Risk level: ${result.risk_level}`,
      `Recommended action: ${result.decision_support.label}`,
      `Final decision: ${finalDecisionLabels[finalDecision]}`,
      `Confidence: ${formatPercent(result.confidence)}`,
      "",
      "Evidence",
      ...result.explanations.map((item) => `- ${item.impact}: ${item.factor}`),
      "",
      "Notes",
      notes || "No notes recorded.",
    ].join("\n"));
  }

  async function uploadBatch(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBatchRows(parseCsvRows(await file.text()));
    if (batchInputRef.current) batchInputRef.current.value = "";
  }

  async function runBatch() {
    if (!batchRows.length) return;
    setBatchRunning(true);
    const nextRows = [...batchRows];
    for (let index = 0; index < nextRows.length; index += 1) {
      nextRows[index] = { ...nextRows[index], status: "scoring", error: undefined };
      setBatchRows([...nextRows]);
      try {
        const scored = sampleMode ? makeSampleResult(nextRows[index].request, index) : await scoreLocation(nextRows[index].request);
        nextRows[index] = { ...nextRows[index], status: "complete", result: scored };
      } catch (caught) {
        nextRows[index] = { ...nextRows[index], status: "failed", error: normalizeUnknownError(caught).message };
      }
      setBatchRows([...nextRows]);
    }
    setBatchRunning(false);
  }

  function exportBatchCsv() {
    const rows = [
      ["location", "score", "risk_level", "recommendation", "confidence", "model_version", "status", "error"].map(escapeCsv),
      ...batchRows.map((row) => [
        row.result?.location.address_normalized ?? row.label,
        row.result?.score ?? "",
        row.result?.risk_level ?? "",
        row.result?.decision_support.label ?? "",
        row.result?.confidence ?? "",
        row.result?.meta.model_version ?? "",
        row.status,
        row.error ?? "",
      ].map(escapeCsv)),
    ];
    exportTextFile(`dekkal-batch-screening-${Date.now()}.csv`, rows.map((row) => row.join(",")).join("\n"), "text/csv;charset=utf-8");
  }

  return (
    <section className="mx-auto w-full max-w-7xl px-3 py-6 sm:px-4 sm:py-8 lg:px-8">
      <div className="mb-6 flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <p className="text-sm uppercase tracking-[0.25em] text-lead">Quote review</p>
          <h2 className="mt-2 text-3xl font-light text-ink sm:text-4xl md:text-5xl">Underwriting dashboard</h2>
        </div>
        <div className="grid gap-2 sm:flex sm:flex-wrap sm:justify-end">
          <HealthBadge health={health} />
          <LlmStatusBadge status={llmStatus} />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="grid gap-5">
          <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-lg font-medium text-ink">Score a Location</h3>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input checked={sampleMode} className="h-4 w-4 accent-mercury-blue" onChange={(event) => setSampleMode(event.target.checked)} type="checkbox" />
                Sample mode
              </label>
            </div>
            <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void submitScore(); }}>
              <label className="grid gap-2 text-sm text-slate-700">
                Address
                <input className="rounded-full border border-slate-200 px-5 py-3 outline-none focus:border-mercury-blue" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Almadies, Dakar" />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-2 text-sm text-slate-700">
                  Latitude
                  <input className="rounded-full border border-slate-200 px-5 py-3 outline-none focus:border-mercury-blue" value={lat} onChange={(event) => setLat(event.target.value)} placeholder="14.734" inputMode="decimal" />
                </label>
                <label className="grid gap-2 text-sm text-slate-700">
                  Longitude
                  <input className="rounded-full border border-slate-200 px-5 py-3 outline-none focus:border-mercury-blue" value={lon} onChange={(event) => setLon(event.target.value)} placeholder="-17.510" inputMode="decimal" />
                </label>
              </div>
              <Button className="rounded-full bg-mercury-blue py-6 text-white hover:bg-mercury-blue/90" type="submit" disabled={loading}>
                {loading ? "Scoring..." : "Run Risk Score"}
              </Button>
            </form>
          </section>

          <section className="h-[360px] overflow-hidden rounded-3xl border border-slate-200 bg-white sm:h-[440px] lg:h-[500px]">
            <MapContainer center={DAKAR_CENTER} zoom={11} minZoom={10} scrollWheelZoom className="h-full w-full">
              <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
              <Rectangle bounds={DAKAR_BOUNDS} pathOptions={{ color: "#5266eb", weight: 2, fillOpacity: 0.04 }} />
              <MapClickHandler onPick={(nextLat, nextLon) => { setLat(String(nextLat)); setLon(String(nextLon)); setAddress(""); }} />
              {markerPosition ? (
                <CircleMarker center={markerPosition} radius={11} pathOptions={{ color: "#ffffff", weight: 3, fillColor: riskColors[result!.risk_level], fillOpacity: 0.95 }}>
                  <Tooltip permanent direction="top" offset={[0, -12]}>{result!.risk_level} - {result!.score}</Tooltip>
                </CircleMarker>
              ) : null}
            </MapContainer>
          </section>

          <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-lg font-medium text-ink">Portfolio Screening</h3>
              <span className="text-sm text-slate-500">{batchRows.length ? `${batchRows.filter((row) => row.status === "complete").length}/${batchRows.length} scored` : "CSV"}</span>
            </div>
            <label className="grid gap-2 text-sm text-slate-700">
              Upload CSV with address or lat/lon columns
              <input ref={batchInputRef} accept=".csv,text/csv" className="rounded-full border border-slate-200 px-5 py-3" type="file" onChange={uploadBatch} />
            </label>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" className="rounded-full" type="button" disabled={!batchRows.length || batchRunning} onClick={runBatch}>{batchRunning ? "Scoring Batch..." : "Run Batch"}</Button>
              <Button variant="outline" className="rounded-full" type="button" disabled={!batchRows.some((row) => row.status === "complete")} onClick={exportBatchCsv}>Export CSV</Button>
            </div>
            <div className="mt-4 grid gap-2">
              {batchRows.length ? batchRows.map((row) => (
                <article className="flex flex-col gap-3 rounded-2xl border border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between" key={row.id}>
                  <div className="min-w-0">
                    <strong className="block truncate text-sm text-ink">{row.label}</strong>
                    <span className="block truncate text-xs text-slate-500">{row.result ? `${row.result.risk_level} ${row.result.score}/100 - ${row.result.decision_support.label}` : row.error ?? row.status}</span>
                  </div>
                  <span className="w-fit rounded-full bg-slate-100 px-3 py-1 text-xs uppercase text-slate-600">{row.status}</span>
                </article>
              )) : <p className="text-sm text-slate-500">Columns accepted: address, location, site, lat, latitude, lon, lng, longitude.</p>}
            </div>
          </section>
        </div>

        <aside className="grid content-start gap-5">
          {error ? <section className="rounded-3xl border border-red-200 bg-red-50 p-4 sm:p-5"><h3 className="text-lg font-medium text-red-900">{error.title}</h3><p className="mt-2 text-sm leading-6 text-red-800">{error.message}</p></section> : null}
          {result ? (
            <>
              <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="grid items-center justify-items-center gap-5 sm:grid-cols-[auto_1fr] sm:justify-items-start">
                  <div
                    aria-label={`Flood risk score ${result.score} out of 100`}
                    className="relative grid h-36 w-36 shrink-0 place-items-center rounded-full shadow-[inset_0_0_0_1px_rgba(15,23,42,0.04)]"
                    style={{ background: `conic-gradient(${riskColors[result.risk_level]} ${scoreDegrees(result.score)}deg, #e8ebf0 0deg)` }}
                  >
                    <div className="absolute inset-4 grid place-items-center rounded-full bg-white shadow-[inset_0_1px_8px_rgba(15,23,42,0.08)]">
                      <div className="grid justify-items-center gap-1 text-center leading-none">
                        <strong className="text-4xl font-medium tabular-nums text-ink">{result.score}</strong>
                        <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-slate-400">out of 100</span>
                      </div>
                    </div>
                    <span className="sr-only">{result.risk_level}</span>
                  </div>
                  <div className="min-w-0 text-center sm:text-left">
                    <span className={`inline-flex rounded-full px-3 py-1 text-xs font-medium ${riskPillClass(result.risk_level)}`}>{result.risk_level}</span>
                    <h3 className="mt-3 text-2xl font-light leading-tight text-ink sm:text-3xl">{result.decision_support.label}</h3>
                    <p className="mt-2 break-words text-sm leading-6 text-slate-600 sm:text-base">{result.location.address_normalized}</p>
                    <div className="mt-4 grid grid-cols-2 gap-3 text-left">
                      <div className="rounded-2xl bg-slate-50 px-3 py-2">
                        <span className="block text-xs uppercase tracking-[0.16em] text-slate-400">Confidence</span>
                        <strong className="mt-1 block text-sm font-medium text-ink">{formatPercent(result.confidence)}</strong>
                      </div>
                      <div className="rounded-2xl bg-slate-50 px-3 py-2">
                        <span className="block text-xs uppercase tracking-[0.16em] text-slate-400">Model</span>
                        <strong className="mt-1 block truncate text-sm font-medium text-ink">{result.meta.model_version}</strong>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
              <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"><h3 className="text-lg font-medium text-ink">Risk Components</h3><span className="text-sm capitalize text-slate-500">{result.meta.data_completeness} data</span></div>
                <div className="grid gap-4"><ComponentBar label="Historical risk" value={result.components.historical_risk} /><ComponentBar label="Structural vulnerability" value={result.components.structural_vulnerability} /><ComponentBar label="Extreme scenario risk" value={result.components.extreme_scenario_risk} /></div>
              </section>
              <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"><h3 className="text-lg font-medium text-ink">Evidence</h3><span className="text-sm text-slate-500">{formatPercent(result.confidence)} confidence</span></div>
                <div className="grid gap-2">{result.explanations.map((item) => <article className="rounded-2xl border border-slate-100 p-3" key={`${item.factor}-${item.impact}`}><span className={`inline-flex rounded-full px-3 py-1 text-xs ${impactClass(item.impact)}`}>{item.impact}</span><p className="mt-2 text-sm leading-6 text-slate-700">{item.factor}</p></article>)}</div>
              </section>
              {result.llm_explanation ? (
                <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
                  <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <Brain className="text-mercury-blue" size={18} />
                      <h3 className="text-lg font-medium text-ink">LLM Explanation</h3>
                    </div>
                    <span className="text-sm capitalize text-slate-500">
                      {result.llm_explanation.provider} · {result.llm_explanation.status}
                    </span>
                  </div>
                  <p className="text-sm leading-6 text-slate-700">{result.llm_explanation.narrative}</p>
                  {result.llm_explanation.breakdown ? (
                    <div className="mt-4 grid gap-3">
                      {[
                        ["Historical risk", result.llm_explanation.breakdown.historical_risk],
                        ["Structural vulnerability", result.llm_explanation.breakdown.structural_vulnerability],
                        ["Extreme scenario risk", result.llm_explanation.breakdown.extreme_scenario_risk],
                      ].map(([label, body]) => (
                        <article className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3" key={label}>
                          <strong className="block text-sm text-ink">{label}</strong>
                          <p className="mt-1 text-sm leading-6 text-slate-600">{body}</p>
                        </article>
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
              <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"><h3 className="text-lg font-medium text-ink">Underwriting Decision</h3><span className="text-xs uppercase tracking-widest text-slate-400">human led</span></div>
                <div className="grid gap-2 sm:grid-cols-2">{(Object.keys(finalDecisionLabels) as FinalDecision[]).map((decision) => <Button variant={finalDecision === decision ? "secondary" : "outline"} className="rounded-full whitespace-normal" key={decision} type="button" onClick={() => setFinalDecision(decision)}>{finalDecisionLabels[decision]}</Button>)}</div>
                <label className="mt-4 grid gap-2 text-sm text-slate-700">Case notes<textarea className="min-h-28 rounded-3xl border border-slate-200 p-4 outline-none focus:border-mercury-blue" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Record broker context, inspection requirement, pricing rationale, or manager approval notes." /></label>
                <div className="mt-4 flex flex-wrap gap-2"><Button variant="outline" className="rounded-full" type="button" onClick={saveCase}>Save Case</Button><Button variant="outline" className="rounded-full" type="button" onClick={exportCurrentReport}>Export Report</Button></div>
              </section>
              {savedCases.length ? <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5"><div className="mb-4 flex items-center justify-between"><h3 className="text-lg font-medium text-ink">Saved Reviews</h3><span className="text-sm text-slate-500">{savedCases.length} cases</span></div><div className="grid gap-2">{savedCases.slice(0, 5).map((item) => <article className="rounded-2xl border border-slate-100 p-3" key={item.id}><strong className="block truncate text-sm text-ink">{item.location}</strong><span className="text-xs text-slate-500">{item.riskLevel} {item.score}/100 - {finalDecisionLabels[item.finalDecision]}</span></article>)}</div></section> : null}
            </>
          ) : (
            <section className="rounded-3xl border border-slate-200 bg-white p-6 sm:p-8">
              <Gauge className="mb-5 text-mercury-blue" />
              <h3 className="text-3xl font-light text-ink">No score yet</h3>
              <p className="mt-3 text-slate-600">Submit an address or select coordinates on the Dakar map to start an underwriting review.</p>
            </section>
          )}
        </aside>
      </div>
    </section>
  );
}
