import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  FolderOpen,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ProceduralSoundEngine } from './engine/audio';
import { ExportProgressInfo, exportSimulationToMp4 } from './engine/exporter';
import { ensureRapierInitialized } from './engine/physics';
import { isElectronDesktop, loadProductionRecords } from './engine/records';
import { renderSimulationFrame } from './engine/renderer';
import { generateSeed } from './engine/rng';
import {
  BACKGROUND_THEMES,
  BackgroundThemeId,
  BALL_COLOR_PRESETS,
  GameSimulation,
  ProductionRecord,
  QualityMetrics,
  SimulationConfig,
} from './engine/types';
import { VIDEO_HEIGHT_PX, VIDEO_WIDTH_PX } from './engine/units';
import { ALL_20_GAMES, getGameById } from './games/registry';

const SPEED_OPTIONS = [0.5, 1, 1.5, 2] as const;

function formatSeconds(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export function App() {
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);

  // Selected game & user-facing parameters
  const [gameId, setGameId] = useState<string>(ALL_20_GAMES[0].metadata.id);
  const [seed, setSeed] = useState<number>(() => generateSeed());
  const [createdAtIso, setCreatedAtIso] = useState<string>(() => new Date().toISOString());
  const [challengeTitle, setChallengeTitle] = useState<string>(ALL_20_GAMES[0].metadata.defaultHook);
  const [gameSpeed, setGameSpeed] = useState<number>(1);
  const [ballSizeMultiplier, setBallSizeMultiplier] = useState<number>(1.0);
  const [targetQuantity, setTargetQuantity] = useState<number>(
    ALL_20_GAMES[0].metadata.defaultTargetQuantity ?? 0
  );
  const [background, setBackground] = useState<BackgroundThemeId>('charcoal');
  const [ballColor, setBallColor] = useState<string>(BALL_COLOR_PRESETS[0].hex);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Playback & UI state
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [elapsedTime, setElapsedTime] = useState<number>(0);
  const [qualitySnapshot, setQualitySnapshot] = useState<QualityMetrics | null>(null);
  const [gameDropdownOpen, setGameDropdownOpen] = useState<boolean>(false);
  const [recordsModalOpen, setRecordsModalOpen] = useState<boolean>(false);
  const [records, setRecords] = useState<ProductionRecord[]>(() => loadProductionRecords());

  // Export state
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<ExportProgressInfo | null>(null);
  const [exportStatusMessage, setExportStatusMessage] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  // Refs for simulation, canvas, and procedural audio
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const simRef = useRef<GameSimulation | null>(null);
  const soundEngineRef = useRef<ProceduralSoundEngine | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const selectedEntry = useMemo(() => getGameById(gameId), [gameId]);
  const meta = selectedEntry.metadata;

  // Initialize Rapier 2D once
  useEffect(() => {
    ensureRapierInitialized()
      .then(() => {
        soundEngineRef.current = new ProceduralSoundEngine();
        setEngineReady(true);
      })
      .catch((err) => {
        setEngineError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  useEffect(() => {
    soundEngineRef.current?.setEnabled(soundEnabled);
  }, [soundEnabled]);

  // Close Choose Game menu on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setGameDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, []);

  // Build simulation config affecting physics initialization
  const physicsConfig = useMemo<SimulationConfig>(
    () => ({
      gameId: meta.id,
      seed,
      challengeTitle,
      background,
      ballColor,
      ballSizeMultiplier: meta.supportsBallSize ? ballSizeMultiplier : 1.0,
      targetQuantity: meta.supportsTargetQuantity
        ? targetQuantity || (meta.defaultTargetQuantity ?? 0)
        : 0,
      maxDurationSeconds: meta.defaultDurationSeconds,
    }),
    // Note: challengeTitle and background update live without resetting physics;
    // physics resets only when physical parameters or seed/game change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [meta.id, seed, ballSizeMultiplier, targetQuantity, ballColor]
  );

  // Keep live visual title & color synced on active simulation
  const challengeTitleRef = useRef(challengeTitle);
  challengeTitleRef.current = challengeTitle;
  const backgroundRef = useRef(background);
  backgroundRef.current = background;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const gameSpeedRef = useRef(gameSpeed);
  gameSpeedRef.current = gameSpeed;

  const rebuildSimulation = useCallback(() => {
    if (!engineReady) return;
    simRef.current?.dispose();
    const entry = getGameById(physicsConfig.gameId);
    const sim = entry.create({
      ...physicsConfig,
      challengeTitle: challengeTitleRef.current,
      background: backgroundRef.current,
    });
    simRef.current = sim;
    setElapsedTime(0);
    setQualitySnapshot(sim.getQualityMetrics());
    setIsPlaying(true);

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (ctx) {
      const state = sim.getRenderState();
      state.challengeTitle = challengeTitleRef.current;
      renderSimulationFrame(ctx, state, backgroundRef.current);
    }
  }, [engineReady, physicsConfig]);

  useEffect(() => {
    rebuildSimulation();
    return () => {
      simRef.current?.dispose();
      simRef.current = null;
    };
  }, [rebuildSimulation]);

  // Main decoupled animation & fixed-timestep physics loop
  useEffect(() => {
    if (!engineReady) return;
    let rafId = 0;
    let lastTimestamp = performance.now();
    let uiSyncAccum = 0;

    const tick = (now: number) => {
      const wallDt = Math.min(0.05, Math.max(0, (now - lastTimestamp) / 1000));
      lastTimestamp = now;

      const sim = simRef.current;
      if (sim) {
        if (isPlayingRef.current && !isExporting && !sim.isFinished()) {
          // Advance simulation time scaled by gameSpeed while keeping internal FIXED_DT = 1/120s constant!
          const emitted = sim.step(wallDt * gameSpeedRef.current);
          if (emitted.length > 0) {
            soundEngineRef.current?.playEvents(emitted);
          }
        }

        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (ctx) {
          const frame = sim.getRenderState();
          frame.challengeTitle = challengeTitleRef.current;
          renderSimulationFrame(ctx, frame, backgroundRef.current);

          uiSyncAccum += wallDt;
          if (uiSyncAccum >= 0.08 || sim.isFinished()) {
            uiSyncAccum = 0;
            setElapsedTime(frame.simTime);
            setQualitySnapshot(sim.getQualityMetrics());
            if (sim.isFinished() && isPlayingRef.current) {
              setIsPlaying(false);
            }
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [engineReady, isExporting]);

  const handleSelectGame = (nextId: string) => {
    const entry = getGameById(nextId);
    setGameId(nextId);
    setChallengeTitle(entry.metadata.defaultHook);
    setBallSizeMultiplier(1.0);
    setTargetQuantity(entry.metadata.defaultTargetQuantity ?? 0);
    setSeed(generateSeed());
    setCreatedAtIso(new Date().toISOString());
    setGameDropdownOpen(false);
    setExportStatusMessage(null);
  };

  const handleNewVariation = () => {
    setSeed(generateSeed());
    setCreatedAtIso(new Date().toISOString());
    setExportStatusMessage(null);
  };

  const handleRestart = () => {
    rebuildSimulation();
  };

  const handleTogglePlay = () => {
    const sim = simRef.current;
    if (sim && sim.isFinished()) {
      rebuildSimulation();
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  const handleFullscreen = () => {
    const el = previewContainerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const handleExportVideo = async () => {
    if (isExporting || !engineReady) return;
    setIsPlaying(false);
    setIsExporting(true);
    setExportStatusMessage(null);
    setExportProgress({ phase: 'simulating', currentFrame: 0, totalFrames: 1, percent: 0 });

    const abortController = new AbortController();
    exportAbortRef.current = abortController;

    const fullExportConfig: SimulationConfig = {
      gameId: meta.id,
      seed,
      challengeTitle,
      background,
      ballColor,
      ballSizeMultiplier: meta.supportsBallSize ? ballSizeMultiplier : 1.0,
      targetQuantity: meta.supportsTargetQuantity
        ? targetQuantity || (meta.defaultTargetQuantity ?? 0)
        : 0,
      maxDurationSeconds: meta.defaultDurationSeconds,
    };

    try {
      const entry = getGameById(meta.id);
      const outcome = await exportSimulationToMp4({
        createSimulation: (cfg) => entry.create(cfg),
        config: fullExportConfig,
        createdAtIso,
        soundEnabled,
        abortSignal: abortController.signal,
        onProgress: (info) => setExportProgress(info),
      });

      setRecords(loadProductionRecords());
      setExportStatusMessage(
        outcome.savedDesktopPath
          ? `Saved MP4 & Production Record to: ${outcome.savedDesktopPath}`
          : `Exported ${outcome.filename} (SHA-256: ${outcome.record.sha256.slice(0, 12)}…)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setExportStatusMessage(msg);
    } finally {
      setIsExporting(false);
      setExportProgress(null);
      exportAbortRef.current = null;
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const handleOpenProjectFolder = async () => {
    if (isElectronDesktop() && window.physiloopDesktop) {
      await window.physiloopDesktop.openProjectFolder();
    } else {
      setRecords(loadProductionRecords());
      setRecordsModalOpen(true);
    }
  };

  const downloadRecordJson = (rec: ProductionRecord) => {
    const blob = new Blob([JSON.stringify(rec, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rec.exportedFilename.replace(/\.mp4$/i, '')}.record.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  if (engineError) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#14161A] text-white p-6">
        <div className="max-w-md border border-neutral-800 bg-[#1B1E24] p-6 rounded-lg">
          <h1 className="text-lg font-semibold mb-2">Physics Initialization Error</h1>
          <p className="text-sm text-neutral-400">{engineError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#14161A] text-neutral-100 overflow-hidden">
      {/* Top Toolbar (Section 8: PhysiLoop Dynamics | Choose Game | New Variation | Export Video) */}
      <header className="h-14 shrink-0 border-b border-neutral-800 bg-[#181B20] px-5 flex items-center justify-between">
        <div className="flex items-center gap-5">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
            <span className="font-semibold tracking-tight text-white text-base">
              PhysiLoop Dynamics
            </span>
          </div>

          {/* Choose Game Dropdown */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setGameDropdownOpen((o) => !o)}
              disabled={isExporting}
              className="h-9 px-3.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-neutral-700 text-sm font-medium text-white flex items-center gap-2.5 transition-colors disabled:opacity-50"
            >
              <span className="text-neutral-400 font-mono text-xs">
                {String(meta.number).padStart(2, '0')}
              </span>
              <span>{meta.name}</span>
              <ChevronDown className="w-4 h-4 text-neutral-400" />
            </button>

            {gameDropdownOpen && (
              <div className="absolute left-0 mt-1.5 w-80 max-h-[72vh] overflow-y-auto rounded-lg border border-neutral-700 bg-[#1C1F26] shadow-2xl z-50 py-1">
                {ALL_20_GAMES.map((g) => {
                  const active = g.metadata.id === gameId;
                  return (
                    <button
                      key={g.metadata.id}
                      type="button"
                      onClick={() => handleSelectGame(g.metadata.id)}
                      className={`w-full text-left px-3.5 py-2 flex items-start gap-3 transition-colors ${
                        active
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'text-neutral-200 hover:bg-neutral-800/80'
                      }`}
                    >
                      <span className="font-mono text-xs text-neutral-500 mt-0.5">
                        {String(g.metadata.number).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{g.metadata.name}</div>
                        <div className="text-xs text-neutral-400 truncate">
                          {g.metadata.defaultHook}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleNewVariation}
            disabled={isExporting}
            className="h-9 px-3.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-neutral-700 text-sm font-medium text-neutral-100 flex items-center gap-2 transition-colors disabled:opacity-50"
            title={`Current Seed: ${seed} — Generates new physical layout & initial trajectory`}
          >
            <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
            <span>New Variation</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleExportVideo}
          disabled={isExporting || !engineReady}
          className="h-9 px-4 rounded-md bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold text-sm flex items-center gap-2 transition-colors disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
          <span>Export Video</span>
        </button>
      </header>

      {/* Main Single Workspace: Center Vertical Preview + Minimal Right Controls Panel */}
      <div className="flex-1 min-h-0 flex">
        {/* Center Preview Stage */}
        <main className="flex-1 min-w-0 flex flex-col items-center justify-center p-4 bg-[#121418] relative">
          <div
            ref={previewContainerRef}
            className="relative flex items-center justify-center max-h-[calc(100vh-146px)] aspect-[9/16] h-full rounded-md overflow-hidden border border-neutral-800 shadow-2xl bg-black"
          >
            <canvas
              ref={canvasRef}
              width={VIDEO_WIDTH_PX}
              height={VIDEO_HEIGHT_PX}
              className="w-full h-full object-contain block"
            />
          </div>

          {/* Center Transport Controls: Play/Pause, Restart, Fullscreen, Elapsed Time */}
          <div className="mt-3 flex items-center gap-3 bg-[#1A1D23] border border-neutral-800 rounded-md px-3.5 py-1.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              disabled={isExporting}
              className="p-1.5 rounded hover:bg-neutral-800 text-white transition-colors disabled:opacity-40"
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              disabled={isExporting}
              className="p-1.5 rounded hover:bg-neutral-800 text-neutral-200 transition-colors disabled:opacity-40"
              title="Restart Simulation"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleFullscreen}
              className="p-1.5 rounded hover:bg-neutral-800 text-neutral-200 transition-colors"
              title="Fullscreen Preview"
            >
              <Maximize2 className="w-4 h-4" />
            </button>

            <div className="h-4 w-px bg-neutral-800 mx-0.5" />

            <span className="font-mono text-xs text-neutral-300 tabular-nums">
              {formatSeconds(elapsedTime)} / {formatSeconds(meta.defaultDurationSeconds)}
            </span>
          </div>

          {/* Subtle Studio-Only Pacing Suggestion (Section 12 — hidden from exported video!) */}
          {qualitySnapshot?.needsVariationSuggestion && (
            <div className="mt-2 px-3 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
              <span>{qualitySnapshot.suggestionReason}</span>
              <button
                type="button"
                onClick={handleNewVariation}
                className="underline font-medium hover:text-white"
              >
                New Variation
              </button>
            </div>
          )}

          {exportStatusMessage && !isExporting && (
            <div className="mt-2 px-3 py-1 rounded bg-neutral-800/90 border border-neutral-700 text-neutral-200 text-xs max-w-lg truncate">
              {exportStatusMessage}
            </div>
          )}
        </main>

        {/* Right Controls Panel (Section 8 — Only Relevant Controls) */}
        <aside className="w-80 shrink-0 border-l border-neutral-800 bg-[#181B20] p-5 flex flex-col justify-between overflow-y-auto">
          <div className="space-y-5">
            {/* Challenge Title */}
            <div>
              <label className="block text-xs font-medium text-neutral-400 mb-1.5">
                Challenge Title
              </label>
              <input
                type="text"
                value={challengeTitle}
                onChange={(e) => setChallengeTitle(e.target.value)}
                maxLength={72}
                className="w-full h-9 px-3 rounded-md bg-[#121418] border border-neutral-700 focus:border-sky-400 focus:outline-none text-sm text-white"
              />
            </div>

            {/* Game Speed */}
            <div>
              <label className="block text-xs font-medium text-neutral-400 mb-1.5">
                Game Speed
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {SPEED_OPTIONS.map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setGameSpeed(sp)}
                    className={`h-8 rounded text-xs font-medium border transition-colors ${
                      gameSpeed === sp
                        ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                        : 'bg-[#121418] border-neutral-800 text-neutral-300 hover:border-neutral-700'
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </div>

            {/* Ball Size — Displayed ONLY when relevant */}
            {meta.supportsBallSize && (
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-medium text-neutral-400">Ball Size</span>
                  <span className="font-mono text-neutral-300">
                    {Math.round(ballSizeMultiplier * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.75}
                  max={1.35}
                  step={0.05}
                  value={ballSizeMultiplier}
                  onChange={(e) => setBallSizeMultiplier(parseFloat(e.target.value))}
                  className="w-full"
                />
              </div>
            )}

            {/* Target Quantity — Displayed ONLY when relevant */}
            {meta.supportsTargetQuantity && (
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-medium text-neutral-400">
                    {meta.targetQuantityLabel ?? 'Target Quantity'}
                  </span>
                  <span className="font-mono text-neutral-300">{targetQuantity}</span>
                </div>
                <input
                  type="range"
                  min={meta.minTargetQuantity ?? 10}
                  max={meta.maxTargetQuantity ?? 500}
                  step={meta.targetQuantityStep ?? 10}
                  value={targetQuantity}
                  onChange={(e) => setTargetQuantity(parseInt(e.target.value, 10))}
                  className="w-full"
                />
              </div>
            )}

            {/* Background Color (4 Required Choices: Charcoal, Dark Blue, Light Gray, Black) */}
            <div>
              <label className="block text-xs font-medium text-neutral-400 mb-1.5">
                Background Color
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(BACKGROUND_THEMES) as BackgroundThemeId[]).map((bgId) => {
                  const th = BACKGROUND_THEMES[bgId];
                  const active = background === bgId;
                  return (
                    <button
                      key={bgId}
                      type="button"
                      onClick={() => setBackground(bgId)}
                      className={`h-8 px-2.5 rounded text-xs font-medium border flex items-center gap-2 transition-colors ${
                        active
                          ? 'border-sky-400 bg-sky-500/15 text-white'
                          : 'border-neutral-800 bg-[#121418] text-neutral-300 hover:border-neutral-700'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-sm border border-neutral-600 shrink-0"
                        style={{ backgroundColor: th.canvasBg }}
                      />
                      <span className="truncate">{th.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Ball Color */}
            <div>
              <label className="block text-xs font-medium text-neutral-400 mb-1.5">
                Ball Color
              </label>
              <div className="flex items-center gap-2">
                {BALL_COLOR_PRESETS.map((preset) => {
                  const active = ballColor.toLowerCase() === preset.hex.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setBallColor(preset.hex)}
                      title={preset.label}
                      className={`w-7 h-7 rounded-full transition-transform ${
                        active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#181B20] scale-105' : 'opacity-85 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  );
                })}
              </div>
            </div>

            {/* Sound On/Off */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setSoundEnabled((s) => !s)}
                className="w-full h-9 px-3 rounded-md bg-[#121418] hover:bg-[#20242C] border border-neutral-800 text-sm flex items-center justify-between transition-colors"
              >
                <span className="text-neutral-300">Sound</span>
                <span className="flex items-center gap-1.5 text-xs font-medium text-white">
                  {soundEnabled ? (
                    <>
                      <Volume2 className="w-4 h-4 text-sky-400" />
                      <span>On</span>
                    </>
                  ) : (
                    <>
                      <VolumeX className="w-4 h-4 text-neutral-500" />
                      <span className="text-neutral-400">Off</span>
                    </>
                  )}
                </span>
              </button>
            </div>
          </div>

          {/* Simple Open Project Folder Action (Section 15) */}
          <div className="pt-5 border-t border-neutral-800 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-neutral-500 font-mono">
              <span>Seed: {seed}</span>
              <span>1080×1920 • 60fps</span>
            </div>
            <button
              type="button"
              onClick={handleOpenProjectFolder}
              className="w-full h-8 px-3 rounded bg-[#20242C] hover:bg-[#282D37] border border-neutral-700 text-xs font-medium text-neutral-200 flex items-center justify-center gap-2 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5 text-neutral-400" />
              <span>Open Project Folder</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Offline Deterministic MP4 Export Progress Modal */}
      {isExporting && exportProgress && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-md rounded-lg border border-neutral-700 bg-[#1B1E24] p-6 shadow-2xl">
            <h2 className="text-base font-semibold text-white mb-1">
              Exporting 1080×1920 @ 60 FPS MP4
            </h2>
            <p className="text-xs text-neutral-400 mb-4">
              {exportProgress.phase === 'simulating' &&
                `Stepping deterministic 120 Hz physics & encoding H.264 frame ${exportProgress.currentFrame} / ${exportProgress.totalFrames}…`}
              {exportProgress.phase === 'encoding_audio' &&
                'Synthesizing & encoding synchronized AAC procedural audio…'}
              {exportProgress.phase === 'finalizing' &&
                'Finalizing MP4 container, SHA-256 hash & Production Record…'}
            </p>

            <div className="w-full h-2.5 bg-neutral-800 rounded-full overflow-hidden mb-4">
              <div
                className="h-full bg-sky-400 transition-all duration-150"
                style={{ width: `${exportProgress.percent}%` }}
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-neutral-300">
                {exportProgress.percent}%
              </span>
              <button
                type="button"
                onClick={handleCancelExport}
                className="h-8 px-3.5 rounded bg-neutral-800 hover:bg-neutral-700 text-xs font-medium text-neutral-200 transition-colors"
              >
                Cancel Export
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Minimal Local Project Records Modal (used when running in browser preview outside Electron OS folder) */}
      {recordsModalOpen && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-xl max-h-[78vh] flex flex-col rounded-lg border border-neutral-700 bg-[#1B1E24] shadow-2xl">
            <div className="px-5 py-3.5 border-b border-neutral-800 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Local Project Folder — Production Records
                </h2>
                <p className="text-xs text-neutral-400">
                  Truthful simulation configuration, event counts, outcomes, and SHA-256 video hashes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRecordsModalOpen(false)}
                className="p-1 rounded hover:bg-neutral-800 text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
              {records.length === 0 ? (
                <p className="text-xs text-neutral-400 py-8 text-center">
                  No exported videos yet. Click &ldquo;Export Video&rdquo; to generate an MP4 and automatic production record.
                </p>
              ) : (
                records.map((rec) => (
                  <div
                    key={rec.simulationId}
                    className="p-3 rounded border border-neutral-800 bg-[#14161A] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold text-white truncate">
                        {rec.exportedFilename}
                      </div>
                      <div className="text-[11px] text-neutral-400 truncate">
                        {rec.gameName} • Seed {rec.seed} • {rec.finalResult.headline}
                      </div>
                      <div className="text-[10px] font-mono text-neutral-500 truncate">
                        SHA-256: {rec.sha256}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadRecordJson(rec)}
                      className="shrink-0 h-7 px-2.5 rounded bg-neutral-800 hover:bg-neutral-700 text-xs text-neutral-200"
                    >
                      Save JSON
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
