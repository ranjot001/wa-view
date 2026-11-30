// Shared by client and server. Admin-only private realtime channel where rings arrive.
export const LOBBY = "calls:lobby";
// Per-agent channel: rings from chats assigned to that agent.
export const agentLobby = (staffId: string) => `calls:agent:${staffId}`;
