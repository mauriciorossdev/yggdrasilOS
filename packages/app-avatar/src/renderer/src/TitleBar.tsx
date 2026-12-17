import { t } from "./i18n/index.js";
import { ArrowsPointingOutIcon, MinusIcon, XMarkIcon } from "@heroicons/react/20/solid";
import logoUrl from "./assets/logo.png";

/** The desktop app's title bar: the window has no native frame. */
export function TitleBar({ detail }: { detail?: string }) {
  return (
    <div className="title-bar">
      <div className="title-bar-drag">
        <img className="title-bar-logo" src={logoUrl} alt="" draggable={false} />
        <span className="title-bar-project">Yggdrasil</span>
        <span className="title-bar-view">/ Avatar</span>
        {detail && <span className="title-bar-detail">{detail}</span>}
      </div>
      <div className="title-bar-controls">
        <button type="button" className="title-bar-btn" title={t("window.minimize")} aria-label={t("window.minimize")} onClick={() => void window.yggdrasil.window.minimize()}>
          <MinusIcon className="hero-icon" />
        </button>
        <button type="button" className="title-bar-btn" title={t("window.maximize")} aria-label={t("window.maximize")} onClick={() => void window.yggdrasil.window.toggleMaximize()}>
          <ArrowsPointingOutIcon className="hero-icon" />
        </button>
        <button type="button" className="title-bar-btn title-bar-close" title={t("common.close")} aria-label={t("window.close")} onClick={() => void window.yggdrasil.window.close()}>
          <XMarkIcon className="hero-icon" />
        </button>
      </div>
    </div>
  );
}
