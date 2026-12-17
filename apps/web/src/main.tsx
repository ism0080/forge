import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { createClient } from "@app/sdk";
import { routeTree } from "./routeTree.gen";
import "./globals.css";

const queryClient = new QueryClient();
const client = createClient({ baseUrl: import.meta.env.VITE_API_BASE_URL || "" });

const router = createRouter({
  routeTree,
  context: { queryClient, client },
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
