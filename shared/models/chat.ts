// Replit chat-integration types. Re-exported from `shared/schema.ts`.
//
// Pre-port these were Drizzle table objects (`pgTable("conversations")`,
// `pgTable("messages")`); after the SQL Server port the runtime tables
// live in `shared/schema.mssql.ts` and the Drizzle wrappers were removed.
// Only the TypeScript types and Zod insert schemas are needed by callers.
import { z } from "zod";

export interface Conversation {
  id: number;
  title: string;
  createdAt: Date;
}

export interface Message {
  id: number;
  conversationId: number;
  role: string;
  content: string;
  createdAt: Date;
}

export const insertConversationSchema = z.object({
  title: z.string(),
});

export const insertMessageSchema = z.object({
  conversationId: z.number().int(),
  role: z.string(),
  content: z.string(),
});

export type InsertConversation = z.infer<typeof insertConversationSchema>;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
