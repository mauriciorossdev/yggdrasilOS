import { createPortal } from "react-dom";
import {
  ArrowRightIcon,
  ArrowsPointingInIcon,
  ArrowsPointingOutIcon,
  InformationCircleIcon,
  MicrophoneIcon,
  MinusIcon,
  PlayIcon,
  SpeakerWaveIcon,
  ViewColumnsIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import { useI18n } from "../i18n/index.js";
import { Menu, MenuItem, MenuSeparator } from "../ui/index.js";
import type { PaneActionProps } from "./PaneHeaderActions.js";

type Props = PaneActionProps & {
  at: { x: number; y: number };
  /** Closes the menu only; onDismiss also drops the memory tooltip. */
  closeMenu: () => void;
  onDismiss: () => void;
  setMemTip: (at: { x: number; y: number } | null) => void;
};

/** The "…" menu a narrow pane folds its header buttons into. */
export function PaneActionsMenu(props: Props) {
  const { leaf, taskSent, flowLink, dictation, speakLastResponse, exited, isExpanded, docked } = props;
  const { sendInitialTask, openDelegate, setSplitMenu, setIsExpanded, onMinimize, onClose, toggleExpanded, setSpeakMenu } = props;
  const { at, closeMenu, onDismiss, setMemTip } = props;
  const { t } = useI18n();
  return createPortal(
    <Menu x={at.x} y={at.y} onClose={onDismiss}>
      {leaf.initialPrompt && !taskSent && (
        <MenuItem
          onClick={() => {
            closeMenu();
            sendInitialTask();
          }}
        >
          <PlayIcon className="hero-icon" /> {t("term.pane.startTask")}
        </MenuItem>
      )}
      {flowLink && flowLink.targets.length > 0 && (
        <MenuItem
          onClick={() => {
            closeMenu();
            openDelegate();
          }}
        >
          <ArrowRightIcon className="hero-icon" /> {t("term.pane.delegate")}
        </MenuItem>
      )}
      <MenuItem
        onMouseEnter={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const left = r.left - 268;
          setMemTip({ x: left >= 8 ? left : r.right + 8, y: r.top });
        }}
        onMouseLeave={() => setMemTip(null)}
      >
        <InformationCircleIcon className="hero-icon" /> {t("term.pane.memInfo")}
      </MenuItem>
      <MenuItem
        disabled={exited || dictation.phase === "transcribing"}
        onClick={() => {
          closeMenu();
          dictation.toggle();
        }}
      >
        <MicrophoneIcon className="hero-icon" /> {dictation.phase === "recording" ? t("term.pane.stopDictation") : t("term.pane.dictate")}
      </MenuItem>
      <MenuItem
        disabled={exited || speakLastResponse.phase !== "idle"}
        onClick={() => {
          setSpeakMenu({ x: at.x, y: at.y });
          closeMenu();
        }}
      >
        <SpeakerWaveIcon className="hero-icon" /> {t("term.pane.speakLast")}
      </MenuItem>
      <MenuItem
        onClick={() => {
          closeMenu();
          toggleExpanded();
        }}
      >
        {isExpanded ? <ArrowsPointingInIcon className="hero-icon" /> : <ArrowsPointingOutIcon className="hero-icon" />}{" "}
        {isExpanded ? t("term.pane.collapse") : t("term.pane.expand")}
      </MenuItem>
      {!docked && (
        <>
          <MenuItem
            onClick={() => {
              setSplitMenu({ x: at.x, y: at.y });
              closeMenu();
            }}
          >
            <ViewColumnsIcon className="hero-icon" /> {t("term.pane.splitMore")}
          </MenuItem>
          <MenuItem
            onClick={() => {
              closeMenu();
              setIsExpanded(false);
              onMinimize();
            }}
          >
            <MinusIcon className="hero-icon" /> {t("term.pane.minimize")}
          </MenuItem>
        </>
      )}
      {!isExpanded && (
        <>
          <MenuSeparator />
          <MenuItem
            danger
            onClick={() => {
              closeMenu();
              onClose();
            }}
          >
            <XMarkIcon className="hero-icon" /> {t("term.pane.close")}
          </MenuItem>
        </>
      )}
    </Menu>,
    document.body,
  );
}
