import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/svelte";
import Page from "../src/routes/+page.svelte";
import { GET } from "../src/routes/health/+server.js";

// jsdom has no canvas; the page polls /api/status on an interval, which is
// irrelevant to the markup assertions below.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("{}"))),
  );
});

const snapshot = {
  serverTime: "2027-01-01T12:00:00.000Z",
  mqttConnected: false,
  status: {
    showing: null,
    paused: false,
    pausedRemainingSeconds: 0,
    enabledCount: 0,
    totalCount: 0,
    nextSwitchAt: null,
  },
  sources: [],
  screens: [],
  values: {},
};

describe("pixeldash dashboard smoke test", () => {
  it("renders the dashboard header and panel status", () => {
    render(Page, { props: { data: snapshot } });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "pixeldash",
    );
    expect(screen.getByText("On the panel now")).toBeInTheDocument();
    expect(screen.getByText("MQTT offline")).toBeInTheDocument();
    expect(screen.getByText(/Built/)).toBeInTheDocument();
    expect(screen.getByLabelText("Panel brightness")).toBeInTheDocument();
    expect(screen.getByLabelText("Night brightness")).toHaveValue(30);
  });
  it("lists screens with dwell and reorder controls", () => {
    const withScreen = {
      ...snapshot,
      screens: [
        {
          id: 1,
          name: "Lighthouse",
          title: "Lighthouse clock",
          kind: "animation",
          animation: "Lighthouse",
          enabled: true,
          dwell_seconds: 12,
          position: 0,
          preview: "PXS1\nname Lighthouse\n",
        },
      ],
      status: { ...snapshot.status, enabledCount: 1, totalCount: 1 },
    };
    render(Page, { props: { data: withScreen } });
    expect(screen.getByText("Lighthouse clock")).toBeInTheDocument();
    expect(screen.getByLabelText("Lighthouse dwell seconds")).toHaveValue("12");
    expect(
      screen.getByRole("button", { name: "Show now" }),
    ).toBeInTheDocument();
  });
  it("health endpoint returns ok", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
