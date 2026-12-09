import addRoute from "./icons/add-route.svg";
import check from "./icons/check.svg";
import dice from "./icons/dice.svg";
import expand from "./icons/expand.svg";
import filter from "./icons/filter.svg";
import flash from "./icons/flash.svg";
import gallery from "./icons/gallery.svg";
import layer from "./icons/layer.svg";
import list from "./icons/list.svg";
import news from "./icons/news.svg";
import rotate from "./icons/rotate.svg";
import star from "./icons/star.svg";
import thermo from "./icons/thermo.svg";
import video from "./icons/video.svg";
import wrench from "./icons/wrench.svg";
import zoomIn from "./icons/zoom-in.svg";
import zoomOut from "./icons/zoom-out.svg";

// The Streamline pixel icons, drawn as a CSS mask so they take the surrounding text color (light and dark theme).
const URLS = { addRoute, check, dice, expand, filter, flash, gallery, layer, list, news, rotate, star, thermo, video, wrench, zoomIn, zoomOut };
export type PxName = keyof typeof URLS;

export function Px({ name, size = 22 }: { name: PxName; size?: number }) {
  const mask = `url("${URLS[name]}")`;
  return <span className="px" aria-hidden="true" style={{ width: size, height: size, WebkitMaskImage: mask, maskImage: mask }} />;
}
