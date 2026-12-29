import { Component, type ReactNode } from "react";
import Router from "./pages";

/** Catches a crash in any page, so a visitor gets a way back, not a blank page. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="wrap py-16">
        <h1 className="text-3xl font-bold">This page stopped working</h1>
        <p className="mt-3 text-muted">Your saved answers are safe. Reload to continue.</p>
        <button type="button" className="btn btn-primary mt-6" onClick={() => window.location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <Router />
    </ErrorBoundary>
  );
}
