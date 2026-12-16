export function atsPosting(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password) return null;
  if (["boards.greenhouse.io", "job-boards.greenhouse.io"].includes(url.hostname)) {
    const match = url.pathname.match(/^\/([a-z0-9_-]+)\/jobs\/([0-9]+)\/?$/i);
    if (match) {
      const board = match[1]!.toLowerCase();
      const id = match[2]!;
      return { provider: "greenhouse" as const, board, id, url: `https://job-boards.greenhouse.io/${board}/jobs/${id}` };
    }
  }
  if (url.hostname === "jobs.ashbyhq.com") {
    const match = url.pathname.match(/^\/([a-z0-9_-]+)\/([a-f0-9-]{36})(?:\/application)?\/?$/i);
    if (match) {
      const board = match[1]!.toLowerCase();
      const id = match[2]!.toLowerCase();
      return { provider: "ashby" as const, board, id, url: `https://jobs.ashbyhq.com/${board}/${id}` };
    }
  }
  return null;
}
