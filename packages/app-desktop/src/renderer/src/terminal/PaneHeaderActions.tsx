import {
  ArrowRightIcon,
  ArrowsPointingInIcon,
  ArrowsPointingOutIcon,
  MicrophoneIcon,
  MinusIcon,
  PlayIcon,
  SpeakerWaveIcon,
  ViewColumnsIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import { useI18n } from "../i18n/index.js";
import type { FlowLink } from "./flowLinks.js";
import { PaneMemoryInfo } from "./PaneMemory.js";
import type { LeafPane } from "./paneTree.js";
import type { useDictation } from "./useDictation.js";
import type { useSpeakLastResponse } from "./useSpeakLastResponse.js";

export type PaneActionProps = {
  leaf: LeafPane;
  taskSent: boolean;
  flowLink: FlowLink | undefined;
  dictation: ReturnType<typeof useDictation>;
  speakLastResponse: ReturnType<typeof useSpeakLastResponse>;
  exited: boolean;
  isExpanded: boolean;
  docked?: boolean;
  sendInitialTask: () => void;
  openDelegate: () => void;
  setSplitMenu: (at: { x: number; y: number }) => void;
  setIsExpanded: (expanded: boolean) => void;
  onMinimize: () => void;
  onClose: () => void;
  toggleExpanded: () => void;
  setSpeakMenu: (at: { x: number; y: number }) => void;
};

/** The header's buttons, for a pane wide enough to show them all (PaneActionsMenu otherwise). */
export function PaneHeaderActions(props: PaneActionProps) {
  const { leaf, taskSent, flowLink, dictation, speakLastResponse, exited, isExpanded, docked } = props;
  const { sendInitialTask, openDelegate, setSplitMenu, setIsExpanded, onMinimize, onClose, toggleExpanded, setSpeakMenu } = props;
  const { t } = useI18n();
  return (
    <div className="terminal-pane-actions">
      {leaf.initialPrompt && !taskSent && (
        <button
          type="button"
          className="send-task-btn"
          title={leaf.initialPrompt}
          onClick={sendInitialTask}
        >
          {t("term.pane.startTask")} <PlayIcon className="hero-icon" />
        </button>
      )}
      {flowLink && flowLink.targets.length > 0 && (
        <button type="button" className="delegate-btn" title={t("term.pane.delegateTitle")} onClick={openDelegate}>
          {t("term.pane.delegate")} <ArrowRightIcon className="hero-icon" />
        </button>
      )}
      <button
        type="button"
        className={`terminal-mic-button${dictation.phase === "recording" ? " recording" : ""}`}
        title={dictation.phase === "recording" ? t("term.pane.stopDictation") : t("term.pane.dictateTitle")}
        disabled={exited || dictation.phase === "transcribing"}
        onClick={dictation.toggle}
      >
        <MicrophoneIcon className="hero-icon" />
      </button>
      <button
        type="button"
        className={`terminal-speak-button${speakLastResponse.phase !== "idle" ? " loading" : ""}`}
        title={t("term.pane.speakLast")}
        disabled={exited || speakLastResponse.phase !== "idle"}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setSpeakMenu({ x: rect.left, y: rect.bottom + 4 });
        }}
      >
        <SpeakerWaveIcon className="hero-icon" />
      </button>
      <PaneMemoryInfo paneId={leaf.id} />
      <button
        type="button"
        title={isExpanded ? t("term.pane.collapse") : t("term.pane.expand")}
        onClick={toggleExpanded}
      >
        {isExpanded ? (
          <ArrowsPointingInIcon className="hero-icon" />
        ) : (
          <ArrowsPointingOutIcon className="hero-icon" />
        )}
      </button>
      {!docked && (
        <>
          <button
            type="button"
            title={t("term.pane.split")}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setSplitMenu({ x: rect.left, y: rect.bottom + 4 });
            }}
          >
            <ViewColumnsIcon className="hero-icon" />
          </button>
          <button
            type="button"
            title={t("term.pane.minimize")}
            onClick={() => {
              setIsExpanded(false);
              onMinimize();
            }}
          >
            <MinusIcon className="hero-icon" />
          </button>
        </>
      )}
      {!isExpanded && (
        <button type="button" title={t("term.pane.close")} onClick={onClose}>
          <XMarkIcon className="hero-icon" />
        </button>
      )}
    </div>
  );
}
