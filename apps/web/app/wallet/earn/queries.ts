"use client";

import { useQuery } from "@tanstack/react-query";
import { earnApi } from "../../lib/earn-api";

export const earnKeys = { overview: ["earn", "overview"] as const };

export const useEarn = () =>
  useQuery({ queryKey: earnKeys.overview, queryFn: earnApi.overview, refetchInterval: 30_000 });
