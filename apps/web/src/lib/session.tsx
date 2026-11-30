"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { api, setApiUser } from "@/lib/api";
import type { Meta, Site, User } from "@/lib/types";

interface Session {
  meta: Meta | undefined;
  user: User | undefined;
  setUser: (id: string) => void;
  site: Site;
  setSite: (s: Site) => void;
  can: (perm: "alert" | "propose" | "approve") => boolean;
}

const Ctx = createContext<Session | null>(null);
const CAN = { alert: ["intensivist", "nurse"], propose: ["informatics"], approve: ["intensivist"] } as const;

function stored<T extends string>(key: string, fallback: T): T {
  try {
    return (window.localStorage.getItem(key) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const meta = useQuery({ queryKey: ["meta"], queryFn: () => api<Meta>("/meta"), staleTime: Infinity });
  const [userId, setUserId] = useState("mehta");
  const [site, setSiteState] = useState<Site>("A");

  useEffect(() => {
    setUserId(stored("sentinel-user", "mehta"));
    setSiteState(stored<Site>("sentinel-site", "A"));
  }, []);
  setApiUser(userId);

  const user = meta.data?.users.find((u) => u.id === userId);
  const value: Session = {
    meta: meta.data,
    user,
    setUser: (id) => {
      setUserId(id);
      setApiUser(id);
      try { window.localStorage.setItem("sentinel-user", id); } catch {}
    },
    site,
    setSite: (s) => {
      setSiteState(s);
      try { window.localStorage.setItem("sentinel-site", s); } catch {}
    },
    can: (perm) => !!user && (CAN[perm] as readonly string[]).includes(user.role),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}
