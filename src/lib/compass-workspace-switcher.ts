/**
 * Static, server-supplied destinations only. The optional preview override is
 * limited to the organization's Executive OS Vercel hostname pattern and is
 * ignored outside Preview. No request input, query strings, cookies or tokens.
 */
export function executiveWorkspaceOrigin(preview: boolean, configured?: string): string {
  if (preview && configured && /^https:\/\/executive(?:-os)?-[a-z0-9-]+-compassmarketin\.vercel\.app$/.test(configured)) {
    return configured;
  }
  return "https://executive.compassmarketing.ai";
}
