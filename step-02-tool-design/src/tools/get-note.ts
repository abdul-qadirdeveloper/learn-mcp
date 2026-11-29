import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getNote, noteIdSchema, noteTagSchema } from "../notes/store";

const inputSchema = z.object({ id: noteIdSchema });

const outputSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  tag: noteTagSchema,
  createdAt: z.string().describe("ISO 8601 timestamp in UTC."),
});

export function registerGetNote(server: McpServer, kv: KVNamespace): void {
  server.registerTool(
    "get_note",
    {
      title: "Read a note",
      description:
        "Return one note in full (title, body, tag, created time) by its id. Use this when the user wants to read or quote a specific note. If you only know the note's title or topic, call list_notes first to find its id.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const note = await getNote(kv, id);
      if (!note) {
        // Recoverable: the model can look the id up and try again.
        return {
          isError: true,
          content: [{ type: "text", text: `No note has the id ${id}. Call list_notes to see the notes that exist and their ids.` }],
        };
      }
      return {
        content: [{ type: "text", text: `${note.title} [${note.tag}], ${note.createdAt}\n\n${note.body}` }],
        structuredContent: note,
      };
    },
  );
}
