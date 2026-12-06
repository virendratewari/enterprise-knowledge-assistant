import { useCallback, useEffect, useState } from "react";

export type AuthRoutePath = "/login" | "/register";
export type ProtectedRoutePath = "/library" | "/chat" | "/access" | "/readiness";
export type AppRoutePath = AuthRoutePath | ProtectedRoutePath;

export function isAuthRoute(path: AppRoutePath): path is AuthRoutePath {
  return path === "/login" || path === "/register";
}

export function normalizeAppPath(pathname: string): AppRoutePath {
  const cleaned = pathname.replace(/\/+$/, "") || "/";
  switch (cleaned) {
    case "/login":
      return "/login";
    case "/register":
      return "/register";
    case "/chat":
      return "/chat";
    case "/access":
      return "/access";
    case "/readiness":
      return "/readiness";
    case "/":
    case "/library":
    default:
      return "/library";
  }
}

export function useRouteNavigation() {
  const [routePath, setRoutePath] = useState<AppRoutePath>(() =>
    normalizeAppPath(window.location.pathname),
  );

  useEffect(() => {
    const handlePopState = () => {
      setRoutePath(normalizeAppPath(window.location.pathname));
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  const navigate = useCallback((target: AppRoutePath, options: { replace?: boolean } = {}) => {
    const normalized = normalizeAppPath(target);
    if (window.location.pathname !== normalized) {
      if (options.replace) {
        window.history.replaceState(null, "", normalized);
      } else {
        window.history.pushState(null, "", normalized);
      }
    }
    setRoutePath(normalized);
  }, []);

  return {
    routePath,
    navigate,
  };
}
