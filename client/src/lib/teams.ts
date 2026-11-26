// Team colours, in the same order as the server's default team names
// (Red, Blue, Green, Gold, Purple, Orange, Pink, Teal).
const TEAM_COLORS = ["#ff5c6c", "#4d8dff", "#3fe4b0", "#ffd166", "#a77bff", "#ff9f43", "#ff7ac6", "#2ec4c4"];

export function teamColor(teamIndex: number): string {
  return teamIndex < 0 ? "var(--mint)" : TEAM_COLORS[teamIndex % TEAM_COLORS.length];
}
