"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Dashboard } from "../components/dashboard";

export default function Page() {
  const [client] = useState(() => new QueryClient());
  return <QueryClientProvider client={client}><Dashboard /></QueryClientProvider>;
}
