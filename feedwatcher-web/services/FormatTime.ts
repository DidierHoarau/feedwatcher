export function formatTime(seconds: number): string {
  if (!seconds || isNaN(seconds)) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function relativeTime(date: unknown): string {
  const delta = Math.round(
    (new Date().getTime() - new Date(date as any).getTime()) / 1000,
  );
  const minute = 60,
    hour = minute * 60,
    day = hour * 24,
    week = day * 7,
    month = day * 30,
    year = day * 365;
  if (delta < 60) {
    return "just now";
  } else if (delta < hour) {
    return Math.floor(delta / minute) + " minutes ago";
  } else if (delta < 2 * hour) {
    return "1 hour ago";
  } else if (delta < day) {
    return Math.floor(delta / hour) + " hours ago";
  } else if (delta < 2 * day) {
    return "1 day ago";
  } else if (delta < week) {
    return Math.floor(delta / day) + " days ago";
  } else if (delta < 2 * week) {
    return "1 week ago";
  } else if (delta < month) {
    return Math.floor(delta / week) + " weeks ago";
  } else if (delta < 2 * month) {
    return "1 month ago";
  } else if (delta < year) {
    return Math.floor(delta / month) + " months ago";
  } else if (delta < 2 * year) {
    return "1 year ago";
  } else {
    return Math.floor(delta / year) + " years ago";
  }
}
