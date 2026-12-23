import { useCallback, useEffect, useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../i18n/index.js";
import { ApprovalBar } from "@yggdrasil/ui-kit";
import { SessionSidebar } from "./SessionSidebar.js";
import { SettingsView, type SettingsSection } from "../settings/SettingsView.js";
import { OPEN_SETTINGS_EVENT } from "../telemetry/openSettings.js";
import { registerFallbackFileOpener } from "../files/openFileBus.js";
import { DocumentsView } from "../documents/DocumentsView.js";
import { FilesView } from "../files/FilesView.js";
import { MainTabs, type MainTab } from "./MainTabs.js";
import { requestTab } from "./mainTabsBridge.js";
import { ChatSplit } from "../workspace/ChatSplit.js";
import { openWorkspaceTab, workspaceKindFor } from "../workspace/workspaceStore.js";
import { handleEditorRequest } from "../workspace/editorBridge.js";
import { TerminalContainer } from "../terminal/TerminalContainer.js";
import { PaneBranchProvider } from "../terminal/paneBranchContext.js";
import { AgentFlowView } from "../agentFlow/AgentFlowView.js";
import { WorkflowsView } from "../workflows/WorkflowsView.js";
import { WorktreesView } from "../worktrees/WorktreesView.js";
import { BrowserTabView } from "../browser/BrowserTabView.js";
import { RepositoryView } from "../repository/RepositoryView.js";
import { HomeView } from "../home/HomeView.js";
import { WorkspacesCanvas } from "../home/WorkspacesCanvas.js";
import { StudioView } from "../studio/StudioView.js";
import { usePlugins } from "../plugins/usePlugins.js";
import { PluginToolRuntime } from "../plugins/PluginToolRuntime.js";
import { DashboardView } from "../dashboard/DashboardView.js";
import { useTerminalPanes } from "../terminal/terminalPanesStore.js";
import { ChatPanel } from "./ChatPanel.js";
import { useBrowserAgent } from "../browser/browserAgentStore.js";
import { createPortal } from "react-dom";
import { AgentsSidebar } from "./AgentsSidebar.js";
import { SidePanelStack } from "./SidePanelStack.js";
import { useAttachments } from "./useAttachments.js";
import { useChatSession } from "./useChatSession.js";
import { usePluginTabs } from "./usePluginTabs.js";
import { PANEL_RESIZER_WIDTH, useSidePanel } from "./useSidePanel.js";

export function ChatView() {
  const { call, onEvent, connected } = useGateway();
  const { t } = useI18n();
  // Which Settings section is open (null = closed); the composer's "Manage agents…" opens it at Agents.
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [newAgent, setNewAgent] = useState(false);
  useEffect(() => {
    const open = () => setSettingsSection("general");
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, []);
  const panel = useSidePanel();
  const { panelPhase, sidePanel, panelWidth, panelPinned, startPanelResize } = panel;
  const { openInPanel, openDiff, openPluginPanel, openTerminalPanel } = panel;
  const { panes: terminalPanes } = useTerminalPanes();
  const openFile = useCallback(
    (relativePath: string) => {
      // Office files have their own editors in the container beside the chat, not the file side panel.
      const kind = workspaceKindFor(relativePath);
      if (kind) {
        openWorkspaceTab(kind, relativePath);
        requestTab("chat");
        return;
      }
      openInPanel({ kind: "file", path: relativePath });
    },
    [openInPanel],
  );
  useEffect(() => registerFallbackFileOpener(openFile), [openFile]);
  // An agent's office tool call (gateway → main → here): run it on the open editor and answer.
  useEffect(
    () =>
      window.yggdrasil.editors.onRequest((req) => {
        handleEditorRequest(req).then(
          (result) => void window.yggdrasil.editors.reply(req.callId, true, result),
          (err) => void window.yggdrasil.editors.reply(req.callId, false, err instanceof Error ? err.message : String(err)),
        );
      }),
    [],
  );
  const [activeMainTab, setActiveMainTab] = useState<MainTab>(window.yggdrasil.isDefaultProject ? "home" : "chat");
  const { plugins, version: pluginsVersion, reload: reloadPlugins } = usePlugins();
  const { pluginsByKey, openPlugin, openPluginTab, extraTabs } = usePluginTabs({
    plugins,
    pluginsVersion,
    activeMainTab,
    openFile,
    openPluginPanel,
  });
  const browserDock = useBrowserAgent();
  const chatInBrowser = activeMainTab === "browser" && browserDock.open && browserDock.chat && !!browserDock.slot;
  const attachments = useAttachments(call);
  const chat = useChatSession({ call, onEvent, t, attachments, connected });
  const { state, respondApproval, selectSession, newChat, renameSession, deleteSession } = chat;
  const stack = { panel, pluginsByKey, pluginsVersion, terminalPanes, onOpenFile: openFile };

  return (
    <PaneBranchProvider>
      <div className="chat-shell">
        <SessionSidebar
          sessions={state.sessions}
          activeSessionKey={state.sessionKey}
          onSelectSession={(k) => void selectSession(k)}
          onNewChat={newChat}
          onOpenSettings={() => setSettingsSection("general")}
          onRenameSession={(k, title) => void renameSession(k, title)}
          onDeleteSession={(k) => void deleteSession(k)}
          onOpenFile={openFile}
          onOpenDiff={openDiff}
          activeDiffPath={sidePanel?.kind === "diff" && panelPhase !== "exit" ? sidePanel.path : undefined}
          plugins={plugins}
          onOpenPlugin={openPlugin}
          onOpenPluginTab={openPluginTab}
          onOpenPluginPanel={openPluginPanel}
          onReloadPlugins={() => void reloadPlugins()}
        />
        <PluginToolRuntime plugins={plugins} />
        {/* The panel floats over everything by default; pinned, it takes its own column. */}
        <div className="chat-main" style={sidePanel && panelPinned ? { paddingRight: panelWidth + PANEL_RESIZER_WIDTH } : undefined}>
          <MainTabs
            homeContent={window.yggdrasil.isDefaultProject ? <HomeView /> : undefined}
            workspacesContent={window.yggdrasil.isDefaultProject ? <WorkspacesCanvas visible={activeMainTab === "workspaces"} /> : undefined}
            chatContent={
              <ChatSplit
                chat={
                  <div className="chat-with-agents">
                    <div className="chat-column">
                      <ChatPanel
                      chat={chat}
                      attachments={attachments}
                      onOpenFile={openFile}
                      onManageAgents={() => setSettingsSection("agent")}
                      terminalPanes={terminalPanes}
                      onOpenTerminalPanel={openTerminalPanel}
                    />
                    </div>
                    <AgentsSidebar
                      state={state}
                      visible={activeMainTab === "chat"}
                      onNewProjectAgent={() => {
                        setNewAgent(true);
                        setSettingsSection("agent");
                      }}
                    />
                  </div>
                }
              />
            }
            terminalContent={<TerminalContainer />}
            agentFlowContent={<AgentFlowView />}
            worktreesContent={<WorktreesView />}
            workflowsContent={<WorkflowsView />}
            documentsContent={<DocumentsView />}
            browserContent={<BrowserTabView />}
            dashboardContent={<DashboardView plugins={plugins} version={pluginsVersion} />}
            studioContent={<StudioView onOpenFile={openFile} />}
            repositoryContent={<RepositoryView />}
            filesContent={<FilesView />}
            extraTabs={extraTabs}
            onActiveTabChange={setActiveMainTab}
          />
          {/* fs.write/fs.delete/etc. always require approval, even from this
              app's own loopback connection (deliberate — see fs-methods.ts) — but
              ChatPanel's ApprovalBar only renders inside the Chat tab's own hidden
              panel, so a Documents/Terminal/Agent-Flow-triggered approval
              (e.g. saving a file in FileContentPanel) had nowhere visible to
              be answered and just timed out. Same pendingApproval/respondApproval,
              just surfaced as a floating banner when Chat isn't the active tab. */}
          {/* The same conversation as the Chat tab, inside the Browser tab's dock. */}
          {chatInBrowser &&
            createPortal(
              <div className="chat-column">
                <ChatPanel
                  compact
                  chat={chat}
                  attachments={attachments}
                  onOpenFile={openFile}
                  onManageAgents={() => setSettingsSection("agent")}
                  terminalPanes={terminalPanes}
                  onOpenTerminalPanel={openTerminalPanel}
                />
              </div>,
              browserDock.slot!,
            )}
          {state.pendingApproval && activeMainTab !== "chat" && !chatInBrowser && (
            <div className="approval-bar-overlay">
              <ApprovalBar key={state.pendingApproval.requestId} approval={state.pendingApproval} onRespond={respondApproval} />
            </div>
          )}
          {/* Terminal tab: a floating drawer over the panes instead of a side
              column — shrinking .chat-main here would resize/reflow the real
              xterm panes underneath, which the column mode doesn't have to
              worry about for chat/agentFlow/documents. Same panelWidth state
              and drag math as the column's resizer below — just positioned
              absolutely at the drawer's left seam instead of sitting in flow. */}
          {sidePanel && activeMainTab === "terminal" && (
            <>
              <div
                className="file-content-resizer file-content-resizer-drawer"
                style={{ right: panelWidth, visibility: panelPhase === "open" ? undefined : "hidden" }}
                onPointerDown={(e) => startPanelResize(e, false)}
              />
              <SidePanelStack {...stack} extraClassName="file-content-panel-drawer" />
            </>
          )}
        </div>
        {sidePanel && activeMainTab !== "terminal" && (
          <div
            className="file-content-resizer"
            style={{ right: panelWidth, visibility: panelPhase === "open" ? undefined : "hidden" }}
            onPointerDown={(e) => startPanelResize(e, activeMainTab === "browser")}
          />
        )}
        {sidePanel && activeMainTab !== "terminal" && <SidePanelStack {...stack} />}
        {settingsSection && (
          <SettingsView
            initialSection={settingsSection}
            newAgent={newAgent}
            onClose={() => {
              setSettingsSection(null);
              setNewAgent(false);
            }}
          />
        )}
      </div>
    </PaneBranchProvider>
  );
}
