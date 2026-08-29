"use client";

import { useState, useMemo, useCallback, useEffect } from "react";
import {
  Upload,
  MapPin,
  CheckCircle2,
  XCircle,
  Search,
  Download,
  ChevronRight,
  X,
  Clock,
  ExternalLink,
  List as ListIcon,
  Map as MapIcon,
  History,
  FileSpreadsheet,
  Filter,
  Sparkles,
  AlertCircle,
  ArrowLeft,
  SlidersHorizontal,
} from "lucide-react";
import type { MatchResult, PropertyRecord } from "@/lib/matching-engine";
import { parseUploadedFile } from "@/lib/file-parser";

const BOROUGHS = ["Bronx", "Brooklyn", "Manhattan", "Queens", "Staten Island"];

// Rough on-screen regions for the stylized borough map (percent of the map
// panel). Not real geo -- good enough to visually cluster properties by
// borough so the map view works for ANY uploaded file, not just demo data.
const BOROUGH_MAP_REGIONS: Record<string, { x: [number, number]; y: [number, number] }> = {
  BRONX: { x: [48, 62], y: [15, 30] },
  MANHATTAN: { x: [40, 50], y: [32, 65] },
  BROOKLYN: { x: [45, 58], y: [52, 72] },
  QUEENS: { x: [55, 70], y: [36, 50] },
  "STATEN ISLAND": { x: [22, 32], y: [72, 85] },
};

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h << 5) - h + s.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h);
}

function getMapPosition(property: PropertyRecord): { x: number; y: number } {
  const region = BOROUGH_MAP_REGIONS[(property.borough ?? "").toUpperCase()] ?? { x: [40, 60], y: [40, 60] };
  const h = hashString(property.id + property.rawAddress);
  const x = region.x[0] + ((h % 1000) / 1000) * (region.x[1] - region.x[0]);
  const y = region.y[0] + (((h >> 10) % 1000) / 1000) * (region.y[1] - region.y[0]);
  return { x, y };
}

// ---------------------------------------------------------------------------
// Streaming NDJSON parser for the /api/runs response.
// ---------------------------------------------------------------------------

type StreamMessage =
  | { type: "status"; stage: string; boroughs?: string[]; source?: string; count?: number; indexed?: number; message?: string }
  | { type: "init"; total: number; runId: string | null }
  | { type: "result"; result: MatchResult }
  | { type: "done"; availableCount: number; total: number; persisted: boolean }
  | { type: "error"; message: string };

export default function RentalResearchApp() {
  const [stage, setStage] = useState<"upload" | "processing" | "dashboard">("upload");
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedProperties, setParsedProperties] = useState<PropertyRecord[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState("");
  const [results, setResults] = useState<Record<string, MatchResult>>({});
  const [processedOrder, setProcessedOrder] = useState<string[]>([]);
  const [runError, setRunError] = useState<string | null>(null);

  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [rowLimit, setRowLimit] = useState<number | "">("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [viewMode, setViewMode] = useState<"map" | "list">("map");
  const [selected, setSelected] = useState<PropertyRecord | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [boroughFilter, setBoroughFilter] = useState("all");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const propertiesById = useMemo(() => {
    const map = new Map<string, PropertyRecord>();
    parsedProperties.forEach((p) => map.set(p.id, p));
    return map;
  }, [parsedProperties]);

  const handleFileSelect = async (file: File) => {
    setSelectedFile(file);
    setFileName(file.name);
    await parseSelectedFile(file, rowLimit);
  };

  const parseSelectedFile = async (file: File, limit: number | "") => {
    setParseError(null);
    setParseWarnings([]);
    try {
      const parsed = await parseUploadedFile(file, limit === "" ? undefined : limit);
      if (parsed.properties.length === 0) {
        setParseError(
          parsed.warnings[0] ??
            "No usable rows found. Check that the file has an Address/Borough column (or Street Number + Street Name + Borough)."
        );
        setParsedProperties([]);
        return;
      }
      setParsedProperties(parsed.properties);
      setParseWarnings(parsed.warnings);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "Failed to read file.");
      setParsedProperties([]);
    }
  };

  // Re-parse automatically if the row limit changes after a file is already selected.
  useEffect(() => {
    if (selectedFile) parseSelectedFile(selectedFile, rowLimit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowLimit]);

  const startProcessing = useCallback(async () => {
    if (parsedProperties.length === 0) return;
    setStage("processing");
    setResults({});
    setProcessedOrder([]);
    setRunError(null);
    setStatusMessage("Starting...");

    try {
      const response = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ properties: parsedProperties, fileName }),
      });

      if (!response.body) throw new Error("No response stream from server.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const msg: StreamMessage = JSON.parse(line);

          if (msg.type === "status") {
            if (msg.stage === "fetching_sources") {
              setStatusMessage(`Fetching listings for ${msg.boroughs?.join(", ")}...`);
            } else if (msg.stage === "source_fetched") {
              setStatusMessage(
                `${msg.source}: ${msg.count} candidates returned, ${msg.indexed ?? msg.count} indexed for matching`
              );
            } else if (msg.stage === "matching_summary") {
              setStatusMessage(msg.message ?? "Matching complete");
            } else if (msg.stage === "source_failed") {
              setStatusMessage(`${msg.source} failed -- continuing with remaining sources`);
            }
          } else if (msg.type === "init") {
            setStatusMessage("Matching properties...");
          } else if (msg.type === "result") {
            setResults((r) => ({ ...r, [msg.result.propertyId]: msg.result }));
            setProcessedOrder((p) => [...p, msg.result.propertyId]);
          } else if (msg.type === "done") {
            setTimeout(() => setStage("dashboard"), 400);
          } else if (msg.type === "error") {
            setRunError(msg.message);
          }
        }
      }
    } catch (err) {
      setRunError(err instanceof Error ? err.message : "Run failed.");
    }
  }, [parsedProperties, fileName]);

  const filtered = useMemo(() => {
    return parsedProperties.filter((p) => {
      const r = results[p.id];
      if (!r) return false;
      if (statusFilter === "available" && !r.available) return false;
      if (statusFilter === "unavailable" && r.available) return false;
      if (boroughFilter !== "all" && p.borough !== boroughFilter) return false;
      return true;
    });
  }, [parsedProperties, results, statusFilter, boroughFilter]);

  const stats = useMemo(() => {
    const done = Object.values(results);
    const available = done.filter((r) => r.available).length;
    return {
      total: parsedProperties.length,
      checked: done.length,
      available,
      unavailable: done.length - available,
      rate: done.length ? Math.round((available / done.length) * 100) : 0,
    };
  }, [results, parsedProperties]);

  const resetRun = () => {
    setStage("upload");
    setFileName(null);
    setParsedProperties([]);
    setParseError(null);
    setParseWarnings([]);
    setSelectedFile(null);
    setStatusMessage("");
    setResults({});
    setProcessedOrder([]);
    setRunError(null);
    setViewMode("map");
    setSelected(null);
    setStatusFilter("all");
    setBoroughFilter("all");
    setHistoryOpen(false);
    setMobileFiltersOpen(false);
  };

  const downloadCSV = () => {
    const header = ["Address", "Borough", "Available", "Source", "Confidence", "Rent", "Unit", "Sources Checked", "Listing URL"];
    const rows = parsedProperties.map((p) => {
      const r = results[p.id];
      return [
        p.rawAddress,
        p.borough ?? "",
        r?.available ? "YES" : "NO",
        r?.source ?? "-",
        r?.confidence ?? "-",
        r?.evidence?.rent ?? "-",
        r?.evidence?.unit ?? "-",
        r?.sourcesChecked?.join(" > ") ?? "-",
        r?.listingUrl ?? "-",
      ];
    });
    const csv = [header, ...rows]
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "rental_availability_results.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const FilterPanel = () => (
    <>
      <div className="mb-5">
        <div className="text-xs mb-2" style={{ color: "#9AA5B1" }}>
          Status
        </div>
        {["all", "available", "unavailable"].map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className="block w-full text-left text-sm py-1.5 capitalize"
            style={{ color: statusFilter === s ? "#C39A5B" : "#9AA5B1" }}
          >
            {s}
          </button>
        ))}
      </div>
      <div>
        <div className="text-xs mb-2" style={{ color: "#9AA5B1" }}>
          Borough
        </div>
        {["all", ...BOROUGHS].map((b) => (
          <button
            key={b}
            onClick={() => setBoroughFilter(b)}
            className="block w-full text-left text-sm py-1.5"
            style={{ color: boroughFilter === b ? "#C39A5B" : "#9AA5B1" }}
          >
            {b}
          </button>
        ))}
      </div>
    </>
  );

  return (
    <div className="min-h-screen w-full" style={{ background: "#12181F", color: "#EDEBE3", fontFamily: "'IBM Plex Sans', sans-serif" }}>
      {stage === "upload" && (
        <div className="min-h-screen flex flex-col items-center justify-center px-4 sm:px-6 py-10">
          <div className="max-w-xl w-full text-center">
            <div className="flex items-center justify-center gap-2 mb-6" style={{ color: "#C39A5B" }}>
              <MapPin size={18} />
              <span className="font-mono text-xs tracking-widest uppercase">Rental Availability Registry</span>
            </div>
            <h1 className="font-display text-3xl sm:text-5xl mb-4 leading-tight" style={{ color: "#EDEBE3" }}>
              Verify what&apos;s actually
              <br />
              on the market.
            </h1>
            <p className="text-sm sm:text-base mb-8 sm:mb-10 px-2" style={{ color: "#9AA5B1" }}>
              Upload your property list. We check the listing sources, match addresses, and stamp every confirmed
              vacancy with the evidence behind it.
            </p>

            <label
              htmlFor="file-upload"
              className="block cursor-pointer rounded-lg border-2 border-dashed transition-colors"
              style={{ borderColor: fileName ? "#C39A5B" : "#2C3742", background: "#1A222C", padding: "2.5rem 1.5rem" }}
            >
              <input
                id="file-upload"
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
              />
              {fileName ? (
                <div className="flex flex-col items-center gap-2">
                  <FileSpreadsheet size={28} style={{ color: "#C39A5B" }} />
                  <span className="font-mono text-sm break-all px-2">{fileName}</span>
                  {parsedProperties.length > 0 && (
                    <span className="text-xs" style={{ color: "#6FA083" }}>
                      {parsedProperties.length.toLocaleString()} properties parsed
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <Upload size={28} style={{ color: "#9AA5B1" }} />
                  <span className="text-sm" style={{ color: "#9AA5B1" }}>
                    Tap to choose your Excel or CSV file
                  </span>
                  <span className="text-xs font-mono" style={{ color: "#5C6773" }}>
                    .XLSX / .CSV
                  </span>
                </div>
              )}
            </label>

            {parseError && (
              <div
                className="mt-4 flex items-start gap-2 text-left text-xs rounded-md px-3 py-2.5"
                style={{ background: "rgba(181,102,90,0.1)", color: "#B5665A", border: "1px solid rgba(181,102,90,0.3)" }}
              >
                <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                <span>{parseError}</span>
              </div>
            )}

            {parseWarnings.length > 0 && (
              <div
                className="mt-4 flex items-start gap-2 text-left text-xs rounded-md px-3 py-2.5"
                style={{ background: "rgba(195,154,91,0.1)", color: "#C39A5B", border: "1px solid rgba(195,154,91,0.3)" }}
              >
                <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  {parseWarnings.map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center justify-center gap-2 text-left">
              <label htmlFor="row-limit" className="text-xs" style={{ color: "#5C6773" }}>
                Limit to first
              </label>
              <input
                id="row-limit"
                type="number"
                min={1}
                placeholder="all rows"
                value={rowLimit}
                onChange={(e) => setRowLimit(e.target.value === "" ? "" : Number(e.target.value))}
                className="w-24 rounded-md px-2 py-1.5 text-xs font-mono text-center"
                style={{ background: "#1A222C", border: "1px solid #2C3742", color: "#EDEBE3" }}
              />
              <span className="text-xs" style={{ color: "#5C6773" }}>
                rows — good for cheap test runs
              </span>
            </div>

            <button
              onClick={startProcessing}
              disabled={parsedProperties.length === 0}
              className="mt-6 w-full rounded-md py-3.5 sm:py-3 font-medium text-sm tracking-wide transition-opacity disabled:opacity-30"
              style={{ background: "#C39A5B", color: "#12181F" }}
            >
              Start Search
            </button>
          </div>
        </div>
      )}

      {stage === "processing" && (
        <div className="min-h-screen flex flex-col items-center justify-center px-4 sm:px-6 py-10">
          <div className="max-w-lg w-full">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2" style={{ color: "#C39A5B" }}>
                <Search size={16} className="scanline" />
                <span className="font-mono text-xs tracking-widest uppercase">{statusMessage || "Working..."}</span>
              </div>
              <button
                onClick={resetRun}
                className="flex items-center gap-1 text-xs font-mono px-2 py-1 rounded-md border flex-shrink-0"
                style={{ borderColor: "#2C3742", color: "#5C6773" }}
                title="Cancel and go back"
              >
                <ArrowLeft size={12} /> Cancel
              </button>
            </div>
            <div className="font-display text-2xl sm:text-3xl mb-6">
              {processedOrder.length} / {parsedProperties.length} checked
            </div>
            <div className="h-1.5 rounded-full overflow-hidden mb-8" style={{ background: "#1A222C" }}>
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${parsedProperties.length ? (processedOrder.length / parsedProperties.length) * 100 : 0}%`,
                  background: "#C39A5B",
                }}
              />
            </div>

            {runError && (
              <div
                className="mb-4 flex items-start gap-2 text-xs rounded-md px-3 py-2.5"
                style={{ background: "rgba(181,102,90,0.1)", color: "#B5665A", border: "1px solid rgba(181,102,90,0.3)" }}
              >
                <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                <span>{runError}</span>
              </div>
            )}

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {[...processedOrder]
                .reverse()
                .slice(0, 8)
                .map((id) => {
                  const prop = propertiesById.get(id);
                  const r = results[id];
                  if (!prop || !r) return null;
                  return (
                    <div
                      key={id}
                      className="flex items-center justify-between text-sm rounded-md px-3 py-2 gap-2"
                      style={{ background: "#1A222C" }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {r.available ? (
                          <CheckCircle2 size={15} style={{ color: "#6FA083" }} className="flex-shrink-0" />
                        ) : (
                          <XCircle size={15} style={{ color: "#B5665A" }} className="flex-shrink-0" />
                        )}
                        <span className="font-mono text-xs truncate" style={{ color: "#9AA5B1" }}>
                          {prop.rawAddress}
                        </span>
                      </div>
                      <span
                        className="text-xs whitespace-nowrap flex-shrink-0"
                        style={{ color: r.available ? "#6FA083" : "#B5665A" }}
                      >
                        {r.available ? `matched . ${r.source}` : "no listing"}
                      </span>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {stage === "dashboard" && (
        <div className="min-h-screen flex flex-col">
          <div
            className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b gap-2"
            style={{ borderColor: "#2C3742" }}
          >
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                onClick={resetRun}
                className="flex items-center gap-1.5 text-xs font-mono px-2 sm:px-2.5 py-1.5 rounded-md border flex-shrink-0"
                style={{ borderColor: "#2C3742", color: "#C39A5B" }}
                title="Back to upload — start a new run"
              >
                <ArrowLeft size={14} />
                <span className="hidden sm:inline">New Search</span>
              </button>
              <MapPin size={18} style={{ color: "#C39A5B" }} className="flex-shrink-0" />
              <span className="font-display text-base sm:text-lg truncate">{fileName ?? "Run"}</span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={() => setHistoryOpen(true)}
                className="flex items-center gap-1.5 text-xs font-mono px-2.5 sm:px-3 py-1.5 rounded-md border"
                style={{ borderColor: "#2C3742", color: "#9AA5B1" }}
              >
                <History size={13} />
                <span className="hidden sm:inline">Previous Runs</span>
              </button>
              <button
                onClick={downloadCSV}
                className="flex items-center gap-1.5 text-xs font-medium px-2.5 sm:px-3 py-1.5 rounded-md"
                style={{ background: "#C39A5B", color: "#12181F" }}
              >
                <Download size={13} />
                <span className="hidden sm:inline">Download</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px" style={{ background: "#2C3742" }}>
            {[
              { label: "Checked", value: stats.checked, color: "#EDEBE3" },
              { label: "Available", value: stats.available, color: "#6FA083" },
              { label: "Not Available", value: stats.unavailable, color: "#B5665A" },
              { label: "Match Rate", value: `${stats.rate}%`, color: "#C39A5B" },
            ].map((s) => (
              <div key={s.label} style={{ background: "#12181F" }} className="px-4 sm:px-6 py-3 sm:py-4">
                <div className="font-display text-xl sm:text-2xl" style={{ color: s.color }}>
                  {s.value}
                </div>
                <div className="text-[10px] sm:text-xs font-mono uppercase tracking-wide mt-1" style={{ color: "#5C6773" }}>
                  {s.label}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-1 overflow-hidden">
            <div className="w-48 border-r px-4 py-5 hidden md:block flex-shrink-0" style={{ borderColor: "#2C3742" }}>
              <div
                className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wide mb-3"
                style={{ color: "#5C6773" }}
              >
                <Filter size={12} /> Filter
              </div>
              <FilterPanel />
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <div className="flex items-center justify-between mb-4 gap-2">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setMobileFiltersOpen(true)}
                    className="md:hidden flex items-center gap-1.5 text-xs font-mono px-2.5 py-1.5 rounded-md border"
                    style={{ borderColor: "#2C3742", color: "#9AA5B1" }}
                  >
                    <SlidersHorizontal size={13} /> Filter
                  </button>
                  <span className="text-xs font-mono" style={{ color: "#5C6773" }}>
                    {filtered.length} results
                  </span>
                </div>
                <div className="flex rounded-md overflow-hidden border flex-shrink-0" style={{ borderColor: "#2C3742" }}>
                  <button
                    onClick={() => setViewMode("map")}
                    className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs"
                    style={{
                      background: viewMode === "map" ? "#1A222C" : "transparent",
                      color: viewMode === "map" ? "#EDEBE3" : "#5C6773",
                    }}
                  >
                    <MapIcon size={13} /> <span className="hidden xs:inline">Map</span>
                  </button>
                  <button
                    onClick={() => setViewMode("list")}
                    className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs"
                    style={{
                      background: viewMode === "list" ? "#1A222C" : "transparent",
                      color: viewMode === "list" ? "#EDEBE3" : "#5C6773",
                    }}
                  >
                    <ListIcon size={13} /> <span className="hidden xs:inline">List</span>
                  </button>
                </div>
              </div>

              {viewMode === "map" ? (
                <div
                  className="relative rounded-lg overflow-hidden"
                  style={{ background: "#161D26", aspectRatio: "4/3", border: "1px solid #2C3742" }}
                >
                  <svg className="absolute inset-0 w-full h-full opacity-20" preserveAspectRatio="none">
                    <defs>
                      <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                        <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#2C3742" strokeWidth="1" />
                      </pattern>
                    </defs>
                    <rect width="100%" height="100%" fill="url(#grid)" />
                  </svg>
                  {filtered.map((p) => {
                    const r = results[p.id];
                    const pos = getMapPosition(p);
                    return (
                      <button
                        key={p.id}
                        onClick={() => setSelected(p)}
                        className="absolute rounded-full transition-transform active:scale-125"
                        style={{
                          left: `${pos.x}%`,
                          top: `${pos.y}%`,
                          width: 14,
                          height: 14,
                          background: r.available ? "#6FA083" : "#B5665A",
                          boxShadow: r.available
                            ? "0 0 0 4px rgba(111,160,131,0.2)"
                            : "0 0 0 4px rgba(181,102,90,0.15)",
                          transform: "translate(-50%,-50%)",
                        }}
                        title={p.rawAddress}
                      />
                    );
                  })}
                  <div
                    className="absolute bottom-2 left-2 sm:bottom-3 sm:left-3 flex items-center gap-3 sm:gap-4 text-[10px] sm:text-xs font-mono px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-md"
                    style={{ background: "#12181Fcc" }}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full inline-block" style={{ background: "#6FA083" }} />
                      Available
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full inline-block" style={{ background: "#B5665A" }} />
                      Not available
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filtered.map((p) => {
                    const r = results[p.id];
                    return (
                      <button
                        key={p.id}
                        onClick={() => setSelected(p)}
                        className="w-full flex items-center justify-between text-left rounded-md px-3 sm:px-4 py-3 transition-colors active:brightness-110"
                        style={{ background: "#1A222C" }}
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-sm truncate">{p.rawAddress}</div>
                          <div className="text-xs mt-0.5" style={{ color: "#5C6773" }}>
                            {p.borough}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0 ml-2">
                          {r.available ? (
                            <span className="stamp text-xs font-mono" style={{ color: "#6FA083" }}>
                              AVAILABLE
                            </span>
                          ) : (
                            <span className="text-xs font-mono" style={{ color: "#B5665A" }}>
                              NOT FOUND
                            </span>
                          )}
                          <ChevronRight size={15} style={{ color: "#5C6773" }} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-50 flex items-end md:hidden">
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.5)" }} onClick={() => setMobileFiltersOpen(false)} />
          <div
            className="relative w-full max-h-[70vh] overflow-y-auto rounded-t-xl p-5 pb-8"
            style={{ background: "#161D26", borderTop: "1px solid #2C3742" }}
          >
            <div className="flex items-center justify-between mb-4">
              <span className="font-display text-lg">Filters</span>
              <button onClick={() => setMobileFiltersOpen(false)} style={{ color: "#5C6773" }}>
                <X size={18} />
              </button>
            </div>
            <FilterPanel />
            <button
              onClick={() => setMobileFiltersOpen(false)}
              className="mt-6 w-full rounded-md py-3 text-sm font-medium"
              style={{ background: "#C39A5B", color: "#12181F" }}
            >
              Apply
            </button>
          </div>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.5)" }} onClick={() => setSelected(null)} />
          <div
            className="relative w-full sm:w-96 h-full overflow-y-auto p-5 sm:p-6"
            style={{ background: "#161D26", borderLeft: "1px solid #2C3742" }}
          >
            <button onClick={() => setSelected(null)} className="absolute top-5 right-5" style={{ color: "#5C6773" }}>
              <X size={18} />
            </button>
            <div className="font-mono text-xs tracking-widest uppercase mb-1" style={{ color: "#5C6773" }}>
              {selected.borough}
            </div>
            <div className="font-display text-lg sm:text-xl mb-4 pr-6">{selected.rawAddress}</div>

            {results[selected.id]?.available ? (
              <>
                <div className="stamp font-mono text-sm mb-6 inline-block" style={{ color: "#6FA083" }}>
                  AVAILABLE
                </div>
                <div className="space-y-4">
                  <Row label="Source" value={results[selected.id].source ?? "-"} icon={<Sparkles size={13} />} />
                  <Row
                    label="Confidence"
                    value={
                      results[selected.id].confidenceScore != null
                        ? `${Math.round(results[selected.id].confidenceScore!)}%`
                        : results[selected.id].confidence
                    }
                  />
                  {results[selected.id].evidence?.rent && (
                    <Row label="Rent" value={`$${results[selected.id].evidence!.rent!.toLocaleString()}/mo`} />
                  )}
                  {results[selected.id].evidence?.unit && (
                    <Row label="Unit" value={results[selected.id].evidence!.unit!} />
                  )}
                  {results[selected.id].evidence?.beds != null && (
                    <Row label="Bedrooms" value={String(results[selected.id].evidence!.beds)} />
                  )}
                  <Row
                    label="Last Verified"
                    value={new Date(results[selected.id].lastVerified).toLocaleDateString()}
                    icon={<Clock size={13} />}
                  />
                </div>
                <div className="mt-6 pt-5 border-t" style={{ borderColor: "#2C3742" }}>
                  <div className="text-xs font-mono uppercase tracking-wide mb-2" style={{ color: "#5C6773" }}>
                    Search path
                  </div>
                  <div className="text-xs leading-relaxed" style={{ color: "#9AA5B1" }}>
                    Matched on <span style={{ color: "#EDEBE3" }}>{results[selected.id].source}</span> -- stopped
                    checking further sources once a confident address match was found (
                    {results[selected.id].sourcesChecked.join(" -> ")}).
                  </div>
                </div>
                {results[selected.id].listingUrl && (
                  <a
                    href={results[selected.id].listingUrl!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-5 flex items-center gap-1.5 text-xs font-mono"
                    style={{ color: "#C39A5B" }}
                  >
                    <ExternalLink size={13} /> View original listing
                  </a>
                )}
              </>
            ) : (
              <>
                <div className="font-mono text-sm mb-6" style={{ color: "#B5665A" }}>
                  NOT AVAILABLE / NO VERIFIED LISTING
                </div>
                <div className="text-xs leading-relaxed mb-4" style={{ color: "#9AA5B1" }}>
                  {results[selected.id]?.reason}
                </div>
                <div className="text-xs font-mono uppercase tracking-wide mb-2" style={{ color: "#5C6773" }}>
                  Sources checked
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {results[selected.id]?.sourcesChecked.map((s) => (
                    <span
                      key={s}
                      className="text-xs font-mono px-2 py-1 rounded"
                      style={{ background: "#1A222C", color: "#5C6773" }}
                    >
                      {s}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {historyOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.5)" }} onClick={() => setHistoryOpen(false)} />
          <div
            className="relative w-full sm:w-80 h-full overflow-y-auto p-5 sm:p-6"
            style={{ background: "#161D26", borderLeft: "1px solid #2C3742" }}
          >
            <button onClick={() => setHistoryOpen(false)} className="absolute top-5 right-5" style={{ color: "#5C6773" }}>
              <X size={18} />
            </button>
            <div className="font-display text-lg mb-5">Previous Runs</div>
            <div className="space-y-2">
              <div className="rounded-md px-4 py-3" style={{ background: "#1A222C", border: "1px solid #2C3742" }}>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-mono text-sm truncate pr-2">{fileName}</span>
                  <span className="text-xs font-mono flex-shrink-0" style={{ color: "#5C6773" }}>
                    Just now
                  </span>
                </div>
                <div className="text-xs" style={{ color: "#9AA5B1" }}>
                  {stats.checked.toLocaleString()} properties .{" "}
                  <span style={{ color: "#6FA083" }}>{stats.available.toLocaleString()} available</span>
                </div>
              </div>
              <div className="text-xs px-1 pt-2" style={{ color: "#5C6773" }}>
                Run history persists to Supabase once configured -- earlier runs from other sessions will appear
                here too once that's wired into this panel.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between text-sm gap-3">
      <span className="flex items-center gap-1.5 flex-shrink-0" style={{ color: "#5C6773" }}>
        {icon}
        {label}
      </span>
      <span className="font-mono text-right" style={{ color: "#EDEBE3" }}>
        {value}
      </span>
    </div>
  );
}
