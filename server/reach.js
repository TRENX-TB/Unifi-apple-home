/* Can it be reached? 'online', 'connecting' or 'offline'. Not having an answer yet isn't the same as being gone: it's 'connecting' while the app is still trying,
   and 'offline' once that has gone on for too long, or at once when trying again can't help (a refused key).
   A connection that was fine doesn't go on being called online while it's down, not even for a moment: a doorbell that can't hear a ring mustn't look ready. */
export const PATIENCE = 45000;
export class Reach {
  since = 0;
  restart() { this.since = 0; }                       // another console gets its time again
  of(up, hopeless = false, now = Date.now()) {
    if (up) { this.since = 0; return 'online'; }
    if (hopeless) return 'offline';
    this.since ||= now; return now - this.since < PATIENCE ? 'connecting' : 'offline';
  }
}
