/** A time in seconds as the player shows it: `1:05`. */
export const timestamp = (time: number) =>
  `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
