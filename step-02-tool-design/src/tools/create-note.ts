import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { BODY_MAX, createNote, noteTagSchema, TITLE_MAX } from "../notes/store";

const inputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(TITLE_MAX)
    .describe(`A short title naming the customer and topic, at most ${TITLE_MAX} characters, for example "Karachi Foods: price list request".`),
  body: z
    .string()
    .trim()
    .min(1)
    .max(BODY_MAX)
    .describe(`The note itself, at most ${BODY_MAX} characters, for example "Called Ali. Wants the new price list by Friday."`),
  tag: noteTagSchema
    .default("general")
    .describe("What kind of note this is: call, meeting, follow_up (something to do later) or general. Defaults to general."),
});

const outputSchema = z.object({
  id: z.string().describe("The new note's id, for get_note or delete_note."),
  title: z.string(),
  tag: noteTagSchema,
  createdAt: z.string().describe("ISO 8601 timestamp in UTC."),
});

export function registerCreateNote(server: McpServer, kv: KVNamespace): void {
  server.registerTool(
    "create_note",
    {
      title: "Save a note",
      description:
        "Save a new account note with a title, a body and a tag. Use this when the user asks to note, record, log or remember something about a customer, call or meeting. Each call creates a separate note; it cannot edit an existing one.",
      inputSchema,
      outputSchema,
      // Adds data but never overwrites it. Not idempotent: calling twice makes two notes.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ title, body, tag }) => {
      const note = await createNote(kv, { title, body, tag });
      const output = { id: note.id, title: note.title, tag: note.tag, createdAt: note.createdAt };
      return {
        content: [{ type: "text", text: `Saved note "${note.title}" [${note.tag}] with id ${note.id}.` }],
        structuredContent: output,
      };
    },
  );
}
