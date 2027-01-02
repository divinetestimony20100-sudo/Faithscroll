import { lazy, Suspense, useEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { toast } from "sonner";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { loginErrorMessage } from "./const";
import { ThemeProvider } from "./contexts/ThemeContext";

const Home = lazy(() => import("@/pages/Home"));
const OwnerDashboard = lazy(() => import("@/pages/OwnerDashboard"));
const ContentFeed = lazy(() => import("@/pages/ContentFeed"));
const SearchExperience = lazy(() => import("@/pages/SearchExperience"));

// NOTE: About pages
// - Lazy-loaded pages are fetched only when their routes are visited
// - Keep application route declarations synchronized with client/public/manus-routes.json

function Router() {
  return (
    <Suspense fallback={<main role="status" aria-live="polite" style={{ padding: 32 }}>Loading FaithScroll…</main>}>
      <Switch>
        <Route path={"/"} component={Home} />
        <Route path={"/auth/confirmed"} component={Home} />
        <Route path={"/auth/reset-password"} component={Home} />
        <Route path={"/feed"} component={ContentFeed} />
        <Route path={"/search"} component={SearchExperience} />
        <Route path={"/owner"} component={OwnerDashboard} />
        <Route path={"/404"} component={NotFound} />
        {/* Final fallback route */}
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color
// - If you want theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

function App() {
  useEffect(() => {
    const message = loginErrorMessage();
    if (message) toast.error(message);
  }, []);

  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
