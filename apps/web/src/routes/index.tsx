import { useState, type FormEvent } from "react";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppApiError } from "@app/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";

const routeApi = getRouteApi("/");

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const { client } = routeApi.useRouteContext();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["notes"],
    queryFn: () => client.notes.list(),
  });

  const createNote = useMutation({
    mutationFn: (input: { title: string; body: string }) => client.notes.create(input),
    onSuccess: () => {
      setTitle("");
      setBody("");
      queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
  });

  const updateNote = useMutation({
    mutationFn: (input: { id: string; title: string; body: string }) =>
      client.notes.update(input.id, { title: input.title, body: input.body }),
    onSuccess: () => {
      setEditingId(null);
      setEditTitle("");
      setEditBody("");
      queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
  });

  const deleteNote = useMutation({
    mutationFn: (id: string) => client.notes.delete(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notes"] }),
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    createNote.mutate({
      title: title.trim() || `Note ${new Date().toLocaleTimeString()}`,
      body,
    });
  };

  const startEditing = (note: { id: string; title: string; body: string }): void => {
    setEditingId(note.id);
    setEditTitle(note.title);
    setEditBody(note.body);
  };

  return (
    <main className="min-h-screen bg-background p-6 text-foreground">
      <Card className="mx-auto max-w-xl">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>App Web</CardTitle>
            <Badge>SQLite backed</Badge>
          </div>
          <CardDescription>Powered by React, shadcn/ui, TanStack Query and Router.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="mb-4 flex flex-col gap-2">
            <div className="flex gap-2">
              <Input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Note title..."
                className="flex-1"
              />
              <Button type="submit" loading={createNote.isPending}>
                Add
              </Button>
            </div>
            <Input
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Note body (optional)..."
            />
          </form>

          {isLoading && <p className="text-sm text-muted-foreground">Loading...</p>}
          {error && (
            <p className="text-sm text-destructive">
              {error instanceof AppApiError && error.code === "unauthorized"
                ? "API authentication is enabled (`API_TOKEN`). Provide a bearer token or unset `API_TOKEN` for local development."
                : "Could not reach the notes API. Is the server running?"}
            </p>
          )}

          <ul className="space-y-2">
            {data?.notes.map((note) => (
              <li key={note.id} className="rounded-lg border p-3">
                {editingId === note.id ? (
                  <div className="flex flex-col gap-2">
                    <Input
                      value={editTitle}
                      onChange={(event) => setEditTitle(event.target.value)}
                      placeholder="Title"
                    />
                    <Input
                      value={editBody}
                      onChange={(event) => setEditBody(event.target.value)}
                      placeholder="Body"
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() =>
                          updateNote.mutate({
                            id: note.id,
                            title: editTitle,
                            body: editBody,
                          })
                        }
                        loading={updateNote.isPending}
                      >
                        Save
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium">{note.title}</p>
                      {note.body.length > 0 && (
                        <p className="text-sm text-muted-foreground">{note.body}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Button size="sm" variant="outline" onClick={() => startEditing(note)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => deleteNote.mutate(note.id)}
                        loading={deleteNote.isPending}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </main>
  );
}
