import { state, $, on, getScreenIds } from './state.js';
import { initPdfWorker } from './importer.js';
import {
  drainStudioRender,
  drainProjectorRender,
  scheduleFastRender,
  scheduleZoomCrispRender
} from './renderer.js';
import { initProjector, closeAllProjectors } from './projector.js';
import {
  renderQr,
  initHostPeer,
  broadcastStateToRemotes,
  broadcastViewToRemotes,
  broadcastNoteToRemotes,
  cachePreviewFromCanvas,
  startRemoteClient
} from './remote.js';
import {
  initStudioUI,
  syncScreenControlsUI,
  renderHeaderDetachGroup,
  renderScreenManager,
  renderThumbnails,
  renderLibrary,
  updateThumbnailTitles,
  updateStatusBar,
  navigate,
  stepScreen,
  toggleScreenPin,
  toggleSyncAB,
  setActiveTarget,
  syncHostNoteTextarea,
  toggleTimer,
  resetTimer
} from './ui.js';

function wireEventBus() {
  // Importer events
  on('import:complete', () => {
    getScreenIds().forEach((sid) => {
      syncScreenControlsUI(sid);
      drainStudioRender(sid, false);
      drainProjectorRender(sid, false);
    });
    renderLibrary();
    renderThumbnails(true);
    updateStatusBar();
    broadcastStateToRemotes({ includePreviews: true, includeNote: false });
  });

  on('thumbnails:titlesUpdated', ({ deckId }) => {
    updateThumbnailTitles(deckId);
  });

  on('note:updated', (text) => {
    syncHostNoteTextarea(text);
    broadcastNoteToRemotes(text);
  });

  // Renderer events & telemetry
  on('slide:rendered', ({ deckId, page, canvas }) => {
    cachePreviewFromCanvas(deckId, page, canvas);
  });

  on('status:update', () => updateStatusBar());

  // Projector events
  on('projector:stateChanged', ({ sid }) => {
    syncScreenControlsUI(sid);
    renderHeaderDetachGroup();
    if (!$('settingsModal')?.classList.contains('hidden')) {
      renderScreenManager();
    }
    updateStatusBar();
  });

  on('projector:step', ({ sid, delta }) => {
    stepScreen(sid, delta);
  });

  on('projector:goPage', ({ sid, page }) => {
    navigate(sid, page);
  });

  on('projector:viewChanged', ({ sid, fast }) => {
    syncScreenControlsUI(sid);
    broadcastViewToRemotes(sid, fast);
  });

  // Remote command events (received on Host)
  on('remote:commandStep', ({ sid, delta }) => {
    stepScreen(sid, delta);
  });

  on('remote:togglePin', ({ sid }) => {
    toggleScreenPin(sid);
  });

  on('remote:toggleSync', ({ value }) => {
    toggleSyncAB(value);
  });

  on('remote:activeTarget', ({ sid }) => {
    setActiveTarget(sid);
  });

  on('remote:viewApplied', ({ sid, fast }) => {
    syncScreenControlsUI(sid);
    if (fast) {
      scheduleFastRender(sid, true);
      scheduleZoomCrispRender(sid, 120);
    } else {
      drainStudioRender(sid, false);
      drainProjectorRender(sid, false);
    }
  });

  on('remote:noteReceived', ({ text }) => {
    syncHostNoteTextarea(text);
  });

  on('remote:toggleTimer', () => {
    toggleTimer();
  });

  on('remote:resetTimer', () => {
    resetTimer();
  });

  on('remote:localPreviewClosed', () => {
    getScreenIds().forEach((sid) => syncScreenControlsUI(sid));
    syncHostNoteTextarea(state.sharedNote);
    updateStatusBar();
  });
}

function bootstrap() {
  initPdfWorker();
  initProjector();
  wireEventBus();

  const roomBadge = $('roomCodeBadge');
  if (roomBadge) roomBadge.textContent = `ROOM: ${state.roomCode}`;

  const params = new URLSearchParams(window.location.search);
  const remoteRoom = params.get('remote');

  if (remoteRoom) {
    startRemoteClient(remoteRoom);
    return;
  }

  initStudioUI();
  renderQr();
  initHostPeer();

  // Clean up detached projector windows and PeerJS socket on host tab exit
  window.addEventListener('beforeunload', () => {
    closeAllProjectors({ skipStudioRestore: true, silent: true });
    if (state.peer) {
      try { state.peer.destroy(); } catch (_) {}
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}