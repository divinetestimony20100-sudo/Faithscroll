import * as Sentry from "@sentry/react-native";

const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;

Sentry.init({
  dsn: dsn || undefined,
  enabled: Boolean(dsn),
  environment: "staging",
  sendDefaultPii: false,
  tracesSampleRate: 0,
  maxBreadcrumbs: 0,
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
