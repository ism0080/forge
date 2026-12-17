import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { createClient } from "@app/sdk";
import { routeTree } from "./routeTree.gen";
import "./globals.css";

const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL;
const apiBaseUrl =
  configuredApiBaseUrl !== undefined && configuredApiBaseUrl !== ""
    ? configuredApiBaseUrl
    : import.meta.env.DEV
      ? "http://localhost:8787"
      : window.location.origin;
const siteId = "web";
const basePath = "/";

const queryClient = new QueryClient();
const client = createClient({ baseUrl: apiBaseUrl, siteId });

const router = createRouter({
  routeTree,
  basepath: basePath.replace(/\/+$/, ""),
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
