import * as Sentry from "@sentry/react";

const dsn = import.meta.env.VITE_SENTRY_DSN;

Sentry.init({
  dsn: dsn || undefined,
  enabled: Boolean(dsn),
  environment: "staging",
  tracesSampleRate: 0,
  maxBreadcrumbs: 0,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
    frameContextLines: 0,
  },
  beforeBreadcrumb: () => null,
  beforeSend(event) {
    event.user = undefined;
    event.request = undefined;
    event.breadcrumbs = [];
    event.extra = undefined;
    event.contexts = {};
    if (event.message) event.message = "Application error";
    for (const exception of event.exception?.values ?? []) {
      exception.value = exception.type ?? "Error";
    }
    return event;
  },
});
