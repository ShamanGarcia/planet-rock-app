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
import mapPin from "./icons/map-pin.svg";
import navMap from "./icons/nav-gym-map.svg";
import navLog from "./icons/nav-climbing-log.svg";
import navClips from "./icons/nav-clips.svg";
import navFriends from "./icons/nav-friends.svg";
import navProfile from "./icons/nav-profile.svg";
import navAdmin from "./icons/nav-admin.svg";
import move from "./icons/move.svg";

// The Streamline pixel icons, drawn as a CSS mask so they take the surrounding text color (light and dark theme).
const URLS = { addRoute, check, dice, expand, filter, flash, gallery, layer, list, news, rotate, star, thermo, video, wrench, zoomIn, zoomOut, mapPin, navMap, navLog, navClips, navFriends, navProfile, navAdmin, move };
export type PxName = keyof typeof URLS;

export function Px({ name, size = 22 }: { name: PxName; size?: number }) {
  // The nav icons are two-colour pixel art (white fill, black detail): draw them as images, not one-colour masks.
  if (name.startsWith("nav")) return <img className="px-img" src={URLS[name]} alt="" width={size} height={size} />;
  const mask = `url("${URLS[name]}")`;
  return <span className="px" aria-hidden="true" style={{ width: size, height: size, WebkitMaskImage: mask, maskImage: mask }} />;
}
