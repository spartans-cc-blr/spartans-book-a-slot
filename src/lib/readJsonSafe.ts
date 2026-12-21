// Reads a fetch Response as JSON without throwing. A Vercel timeout or crash
// returns an HTML error page, and calling res.json() on it throws, which used
// to leave admin forms stuck on "Saving…" with no message.
export async function readJsonSafe(res: Response): Promise<any> {
  try { return await res.json() } catch { return {} }
}

// Message for a save whose response never came back properly. The write may
// still have happened, so say so rather than inviting a blind retry.
export const UNCERTAIN_SAVE_MESSAGE =
  'The server took too long to respond. The booking may already be saved — check the calendar before trying again.'
