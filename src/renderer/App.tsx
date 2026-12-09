import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_OCR_LANGUAGES, type CompressionLevel, type ToolType } from '../shared/types';
import { CanvasArea } from './components/CanvasArea';
import { CommandPalette, type PaletteCommand } from './components/CommandPalette';
import { FloatingDock } from './components/FloatingDock';
import { ProgressOverlay } from './components/ProgressOverlay';
import { ProtectDialog } from './components/ProtectDialog';
import { StatusBar } from './components/StatusBar';
import {
  DOCK_TOOLS,
  dockToolLabel,
  getToolAvailability,
  PRO_TOOLS,
  WORKSPACES,
  type AvailabilityContext,
  type ProTool,
  type StudioCommand,
  type WorkspaceId,
} from './components/studio-catalog';
import { ThumbnailSidebar } from './components/ThumbnailSidebar';
import { CompressOptions, OcrOptions, type OcrSettings } from './components/ToolOptions';
import { ToolPanel } from './components/ToolPanel';
import { TopBar, type Theme } from './components/TopBar';
import { useStudioSession, useStudioStore } from './store/session';
import { PageView } from './engines/PageView';
import { guideFromDisplay } from './engines/measure';
import { CalibrationDialog } from './components/CalibrationDialog';
import { MeasurePanel } from './components/MeasurePanel';
import { WorkspaceRail } from './components/WorkspaceRail';
import { getPdfApi, isElectron } from './platform/pdf-api';
import { MergeDialog } from './components/MergeDialog';
import { ConvertDialog, NewDocumentDialog } from './components/CreateDialogs';
import { PAPER_SIZES } from './engines/create';

const THEME_STORAGE_KEY = 'ipdf-studio-theme';

function readStoredTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // localStorage kan være utilgængelig – brug standard.
  }
  return 'dark';
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgent);
const MOD = isMac ? '⌘' : 'Ctrl+';

export default function App(): React.JSX.Element {
  const session = useStudioSession();
  const {
    documents,
    activeDocument,
    activeTool,
    setActiveTool,
    capabilities,
    notify,
  } = session;

  const isDesktop = isElectron();
  const [theme, setTheme] = useState<Theme>(readStoredTheme);
  const [workspace, setWorkspace] = useState<WorkspaceId>('pages');
  const [panelOpen, setPanelOpen] = useState(true);
  const [showThumbnails, setShowThumbnails] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [protectOpen, setProtectOpen] = useState(false);
  const [activeProToolId, setActiveProToolId] = useState<string | null>(null);
  const [selectedPages, setSelectedPages] = useState<number[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const activeId = activeDocument?.state.id ?? null;
  useEffect(() => setSelectedPages([]), [activeId]);
  const showGrid = useStudioStore((s) => s.showGrid);
  const showRulers = useStudioStore((s) => s.showRulers);
  const measureTool = useStudioStore((s) => s.measureTool);
  const snapEnabled = useStudioStore((s) => s.snapEnabled);
  const [compressLevel, setCompressLevel] = useState<CompressionLevel>('medium');
  const [ocrSettings, setOcrSettings] = useState<OcrSettings>({ languages: [...DEFAULT_OCR_LANGUAGES], deskew: true });

  /* ---------------- Tema ---------------- */

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignorér – temaet gælder stadig i denne session.
    }
  }, [theme]);

  const toggleTheme = useCallback(() => setTheme((current) => (current === 'dark' ? 'light' : 'dark')), []);

  /* ---------------- Kommandoer ---------------- */

  const hasDocument = activeDocument !== null;
  const availability: AvailabilityContext = {
    hasDocument,
    canEncrypt: capabilities?.canEncrypt ?? false,
    canRunOcr: capabilities?.canRunOcr ?? false,
    isDesktop,
  };

  const selectTool = useCallback(
    (tool: ToolType) => {
      setActiveTool(tool);
      setActiveProToolId(null);
    },
    [setActiveTool],
  );

  const runCommand = useCallback(
    (command: StudioCommand): void => {
      const activePage = activeDocument?.state.activePage ?? 1;
      switch (command) {
        case 'open':
          void session.openFromDialog();
          break;
        case 'save':
          void session.save(false);
          break;
        case 'saveAs':
          void session.save(true);
          break;
        case 'close':
          if (activeDocument !== null) session.closeDocument(activeDocument.state.id);
          break;
        case 'merge':
          setMergeOpen(true);
          break;
        case 'createPdf':
          setNewOpen(true);
          break;
        case 'convert':
          setConvertOpen(true);
          break;
        case 'compress':
          void session.compressActive(compressLevel);
          break;
        case 'ocr':
          void session.runOcrOnActive(ocrSettings.languages, ocrSettings.deskew);
          break;
        case 'toggleGrid':
          useStudioStore.getState().toggleGrid();
          break;
        case 'toggleRulers':
          useStudioStore.getState().toggleRulers();
          break;
        case 'toggleSnap':
          useStudioStore.getState().setSnapEnabled(!useStudioStore.getState().snapEnabled);
          break;
        case 'measure': {
          const current = useStudioStore.getState().measureTool;
          useStudioStore.getState().setMeasureTool(current === null || current === 'calibrate' ? 'distance' : null);
          break;
        }
        case 'calibrate':
          useStudioStore.getState().setMeasureTool(useStudioStore.getState().measureTool === 'calibrate' ? null : 'calibrate');
          break;
        case 'protect':
          setProtectOpen(true);
          break;
        case 'showThumbnails':
          setShowThumbnails(true);
          break;
        case 'rotatePage':
          session.rotatePage(activePage);
          break;
        case 'deletePage':
          session.togglePageDeleted(activePage);
          break;
        case 'toggleTheme':
          toggleTheme();
          break;
      }
    },
    [activeDocument, compressLevel, ocrSettings, session, toggleTheme],
  );

  const runProTool = useCallback(
    (tool: ProTool): void => {
      const state = getToolAvailability(tool, availability);
      if (!state.enabled) {
        if (state.reason !== null) notify('info', `${tool.label}: ${state.reason}`);
        return;
      }
      if (tool.action.kind === 'tool') {
        setActiveTool(tool.action.tool);
        setActiveProToolId(tool.id);
      } else if (tool.action.kind === 'command') {
        runCommand(tool.action.command);
      }
    },
    // availability er afledt af værdierne herunder.
    [availability.hasDocument, availability.canEncrypt, availability.canRunOcr, availability.isDesktop, notify, runCommand, setActiveTool],
  );

  const selectWorkspace = useCallback(
    (id: WorkspaceId) => {
      if (id === workspace) {
        setPanelOpen((open) => !open);
      } else {
        setWorkspace(id);
        setPanelOpen(true);
      }
    },
    [workspace],
  );

  /* ---------------- Kommandopalet ---------------- */

  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    const fileCommands: PaletteCommand[] = [
      { id: 'cmd-open', label: 'Åbn PDF…', group: 'Fil', icon: 'folderOpen', keywords: ['åbn', 'open'], enabled: true, reason: null, shortcut: `${MOD}O`, run: () => runCommand('open') },
      { id: 'cmd-save', label: 'Gem', group: 'Fil', icon: 'save', keywords: ['gem', 'save'], enabled: hasDocument, reason: hasDocument ? null : 'Åbn en PDF først.', shortcut: `${MOD}S`, run: () => runCommand('save') },
      { id: 'cmd-save-as', label: 'Gem som…', group: 'Fil', icon: 'saveAs', keywords: ['gem som', 'eksport'], enabled: hasDocument, reason: hasDocument ? null : 'Åbn en PDF først.', shortcut: `⇧${MOD}S`, run: () => runCommand('saveAs') },
      { id: 'cmd-close', label: 'Luk dokument', group: 'Fil', icon: 'close', keywords: ['luk'], enabled: hasDocument, reason: hasDocument ? null : 'Intet dokument er åbent.', run: () => runCommand('close') },
      { id: 'cmd-theme', label: theme === 'dark' ? 'Skift til lyst tema' : 'Skift til mørkt tema', group: 'Visning', icon: theme === 'dark' ? 'sun' : 'moon', keywords: ['tema', 'mørk', 'lys'], enabled: true, reason: null, run: () => runCommand('toggleTheme') },
    ];

    const workspaceLabel = (id: WorkspaceId): string => WORKSPACES.find((entry) => entry.id === id)?.label ?? '';
    const proCommands: PaletteCommand[] = PRO_TOOLS.map((tool) => {
      const state = getToolAvailability(tool, { hasDocument, canEncrypt: availability.canEncrypt, canRunOcr: availability.canRunOcr, isDesktop });
      return {
        id: `pro-${tool.id}`,
        label: tool.label,
        group: workspaceLabel(tool.workspace),
        icon: tool.icon,
        keywords: [tool.description, ...tool.keywords],
        enabled: state.enabled,
        reason: state.reason,
        run: () => {
          setWorkspace(tool.workspace);
          setPanelOpen(true);
          runProTool(tool);
        },
      };
    });

    const dockCommands: PaletteCommand[] = DOCK_TOOLS.map((entry) => ({
      id: `dock-${entry.tool}`,
      label: `Værktøj: ${entry.label}`,
      group: 'Værktøjer',
      icon: entry.icon,
      keywords: [entry.tool],
      enabled: hasDocument,
      reason: hasDocument ? null : 'Åbn en PDF først.',
      shortcut: entry.shortcut,
      run: () => selectTool(entry.tool),
    }));

    return [...fileCommands, ...proCommands, ...dockCommands];
  }, [availability.canEncrypt, availability.canRunOcr, hasDocument, isDesktop, runCommand, runProTool, selectTool, theme]);

  /* ---------------- Tastaturgenveje ---------------- */

  const shortcutState = useRef({ runCommand, selectTool, stepZoom: session.stepZoom, hasDocument, blocked: false });
  shortcutState.current = {
    runCommand,
    selectTool,
    stepZoom: session.stepZoom,
    hasDocument,
    blocked: paletteOpen || protectOpen,
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const state = shortcutState.current;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (mod && key === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (state.blocked) return;

      if (state.hasDocument && !isTypingTarget(event.target)) {
        const store = useStudioStore.getState();
        if (mod && (key === 'z' || key === 'y')) {
          event.preventDefault();
          if (key === 'y' || event.shiftKey) store.redo();
          else store.undo();
          return;
        }
        const doc = store.documents.find(d => d.state.id === store.activeDocumentId);
        if ((key === 'delete' || key === 'backspace') && doc?.selectedAnnotationId) {
          event.preventDefault();
          store.removeAnnotation(doc.selectedAnnotationId);
          return;
        }
        if ((key === 'delete' || key === 'backspace') && store.selectedMeasurementId !== null && store.measureTool === null) {
          event.preventDefault();
          store.removeMeasurement(store.selectedMeasurementId);
          return;
        }
        if (key === 'escape' && !mod) {
          if (store.measureTool !== null) store.setMeasureTool(null);
          else if (store.selectedMeasurementId !== null) store.selectMeasurement(null);
          return;
        }
        if (key === 'm' && !mod && !event.altKey) {
          event.preventDefault();
          store.setMeasureTool(store.measureTool === 'distance' ? null : 'distance');
          return;
        }
      }
      if (mod) {
        if (key === 'o') {
          event.preventDefault();
          state.runCommand('open');
        } else if (key === 's' && state.hasDocument) {
          event.preventDefault();
          state.runCommand(event.shiftKey ? 'saveAs' : 'save');
        } else if ((key === '=' || key === '+') && state.hasDocument) {
          event.preventDefault();
          state.stepZoom(1);
        } else if (key === '-' && state.hasDocument) {
          event.preventDefault();
          state.stepZoom(-1);
        }
        return;
      }

      if (event.altKey || isTypingTarget(event.target) || !state.hasDocument) return;
      const dockTool = DOCK_TOOLS.find((entry) => entry.shortcut.toLowerCase() === key);
      if (dockTool !== undefined) {
        event.preventDefault();
        state.selectTool(dockTool.tool);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  /* ---------------- Layout ---------------- */

  const docState = activeDocument?.state ?? null;

  return (
    <div className="flex h-full flex-col bg-slate-50 text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100">
      <TopBar
        tabs={documents.map((doc) => ({ id: doc.state.id, fileName: doc.state.fileName, isDirty: doc.state.isDirty }))}
        activeTabId={session.activeDocumentId}
        theme={theme}
        shortcutModifier={MOD}
        onSelectTab={session.setActiveDocumentId}
        onCloseTab={session.closeDocument}
        onOpen={() => runCommand('open')}
        onSave={() => runCommand('save')}
        onSaveAs={() => runCommand('saveAs')}
        onCloseActive={() => runCommand('close')}
        onToggleTheme={toggleTheme}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <div className="flex min-h-0 flex-1">
        <WorkspaceRail activeWorkspace={workspace} panelOpen={panelOpen} onSelectWorkspace={selectWorkspace} />

        {panelOpen && (
          <ToolPanel
            workspace={workspace}
            availability={availability}
            activeToolId={activeProToolId}
            toggledToolIds={[
              ...(showGrid ? ['grid'] : []),
              ...(showRulers ? ['rulers'] : []),
              ...(snapEnabled ? ['guides-snap'] : []),
              ...(measureTool !== null && measureTool !== 'calibrate' ? ['measure'] : []),
              ...(measureTool === 'calibrate' ? ['scale'] : []),
            ]}
            footer={
              workspace === 'edit' ? (
                <CompressOptions level={compressLevel} onChange={setCompressLevel} />
              ) : workspace === 'security' ? (
                <OcrOptions settings={ocrSettings} disabled={!availability.canRunOcr} onChange={setOcrSettings} />
              ) : workspace === 'measure' ? (
                <MeasurePanel />
              ) : undefined
            }
            onRunTool={runProTool}
            onClose={() => setPanelOpen(false)}
          />
        )}

        {activeDocument !== null && showThumbnails && (
          <ThumbnailSidebar
            pages={activeDocument.state.pages}
            pageSizes={activeDocument.pageSizes}
            activePage={activeDocument.state.activePage}
            selectedPages={selectedPages}
            onSelectionChange={setSelectedPages}
            renderThumbnail={(n, w) => <PageView key={activeDocument.state.id} doc={activeDocument} pageNumber={n} widthPx={w} thumbnail />}
            onSelectPage={session.setActivePage}
            onRotatePages={(numbers) => useStudioStore.getState().rotatePages(numbers)}
            onToggleDeletePages={(numbers) => useStudioStore.getState().togglePagesDeleted(numbers)}
            onMovePages={(numbers, toIndex) => useStudioStore.getState().movePages(numbers, toIndex)}
            onInsertFiles={(files, atIndex) => {
              void (async () => {
                // Indsæt i omvendt rækkefølge på samme indeks, så filerne lander i den valgte orden.
                for (const file of [...files].reverse()) {
                  await useStudioStore.getState().insertPdf({ fileName: file.name, data: new Uint8Array(await file.arrayBuffer()) }, atIndex);
                }
              })();
            }}
            onInsertFromDialog={(atIndex) => {
              void (async () => {
                const result = await getPdfApi().openFileDialog();
                if (result.status === 'opened') await useStudioStore.getState().insertPdf(result.file, atIndex);
                else if (result.status === 'error') notify('error', result.message);
              })();
            }}
          />
        )}

        <CanvasArea
          document={
            activeDocument === null
              ? null
              : {
                  id: activeDocument.state.id,
                  fileName: activeDocument.state.fileName,
                  pages: activeDocument.state.pages,
                  pageSizes: activeDocument.pageSizes,
                  zoom: activeDocument.state.zoom,
                  activePage: activeDocument.state.activePage,
                }
          }
          activeTool={activeTool}
          isDesktop={isDesktop}
          onOpen={() => runCommand('open')}
          onDropFiles={(files) => void session.openDroppedFiles(files)}
          onSelectPage={session.setActivePage}
          renderPage={activeDocument ? (n, w, h) => <PageView key={activeDocument.state.id} doc={activeDocument} pageNumber={n} widthPx={w} heightPx={h} /> : undefined}
          onFitZoom={session.setZoom}
          onZoomTo={session.setZoom}
          showRulers={showRulers}
          scale={activeDocument?.state.scale}
          onCreateGuide={(pageNumber, orientation, fraction) => {
            const doc = activeDocument;
            const info = doc?.state.pages.find((p) => p.pageNumber === pageNumber);
            const view = doc?.loaded.geometry[pageNumber - 1]?.view;
            if (!doc || !info || !view) return;
            const guide = guideFromDisplay(orientation, fraction, info.cropBox ?? view, info.rotation);
            useStudioStore.getState().addGuide({ pageNumber, ...guide });
          }}
        >
          {activeDocument !== null && (
            <FloatingDock
              activeTool={activeTool}
              disabled={false}
              onUndo={session.undo}
              onRedo={session.redo}
              canUndo={session.canUndo}
              canRedo={session.canRedo}
              onSelectTool={selectTool}
              shortcutModifier={MOD}
            />
          )}
        </CanvasArea>
      </div>

      <StatusBar
        isDesktop={isDesktop}
        activeToolLabel={
          measureTool === null
            ? dockToolLabel(activeTool)
            : { distance: 'Mål afstand', perimeter: 'Mål omkreds', area: 'Mål areal', calibrate: 'Kalibrér målestok' }[measureTool]
        }
        scaleLabel={activeDocument ? `${activeDocument.state.scale.label} · ${activeDocument.state.scale.unit}` : null}
        page={
          docState !== null
            ? {
                current: Math.max(1, docState.pages.findIndex((p) => p.pageNumber === docState.activePage) + 1),
                total: docState.pages.length,
              }
            : null
        }
        zoom={docState?.zoom ?? null}
        onPageChange={(position) => {
          const target = docState?.pages[Math.max(0, Math.min(docState.pages.length - 1, position - 1))];
          if (target) session.setActivePage(target.pageNumber);
        }}
        onZoomChange={session.setZoom}
        onZoomStep={session.stepZoom}
      />

      <CommandPalette open={paletteOpen} commands={paletteCommands} onClose={() => setPaletteOpen(false)} />

      <ProtectDialog
        open={protectOpen}
        fileName={docState?.fileName ?? ''}
        onCancel={() => setProtectOpen(false)}
        onSubmit={session.protectActive}
      />

      <CalibrationDialog />

      <NewDocumentDialog
        open={newOpen}
        onCancel={() => setNewOpen(false)}
        onCreate={async ({ sizeId, orientation, pages }) => {
          const size = PAPER_SIZES.find((p) => p.id === sizeId) ?? PAPER_SIZES[0]!;
          await useStudioStore.getState().createBlank(size, orientation, pages);
          setNewOpen(false);
        }}
      />

      <ConvertDialog
        open={convertOpen}
        officeAvailable={capabilities?.canConvertOffice ?? false}
        officeReason={isDesktop ? 'Kræver LibreOffice installeret på computeren (gratis fra libreoffice.org). Genstart appen bagefter.' : 'Kun i desktop-appen (kræver LibreOffice).'}
        onCancel={() => setConvertOpen(false)}
        onImages={async (files, mode) => {
          await useStudioStore.getState().convertImages(files, mode);
          setConvertOpen(false);
        }}
        onOffice={async () => {
          await useStudioStore.getState().convertOffice();
          setConvertOpen(false);
        }}
      />

      <MergeDialog
        open={mergeOpen}
        onCancel={() => setMergeOpen(false)}
        onError={(message) => notify('error', message)}
        onMerge={async (files) => {
          await useStudioStore.getState().mergeOrdered(files);
          setMergeOpen(false);
        }}
      />

      <ProgressOverlay tasks={session.tasks} toasts={session.toasts} onDismissToast={session.dismissToast} />
    </div>
  );
}
