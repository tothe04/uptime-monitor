CREATE TABLE monitors (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name                 text        NOT NULL,
  url                  text        NOT NULL,
  webhook_url          text        NOT NULL,
  interval_seconds     integer     NOT NULL CHECK (interval_seconds BETWEEN 5 AND 3600),
  failure_threshold    integer     NOT NULL CHECK (failure_threshold BETWEEN 1 AND 10),
  consecutive_failures integer     NOT NULL DEFAULT 0,
  next_check_at        timestamptz NOT NULL DEFAULT now(),
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE checks (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  monitor_id  integer     NOT NULL REFERENCES monitors ON DELETE CASCADE,
  ok          boolean     NOT NULL,
  status_code integer,
  error       text,
  latency_ms  integer     NOT NULL,
  checked_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checks_monitor ON checks (monitor_id, id DESC);

CREATE TABLE incidents (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  monitor_id  integer     NOT NULL REFERENCES monitors ON DELETE CASCADE,
  opened_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
-- At most one open incident per monitor, enforced by the database.
CREATE UNIQUE INDEX incidents_one_open ON incidents (monitor_id) WHERE resolved_at IS NULL;

-- Outbox: written in the same transaction as the incident change.
CREATE TABLE deliveries (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id     integer     NOT NULL REFERENCES incidents ON DELETE CASCADE,
  event           text        NOT NULL CHECK (event IN ('incident.opened', 'incident.resolved')),
  url             text        NOT NULL,
  payload         jsonb       NOT NULL,
  status          text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'dead')),
  attempts        integer     NOT NULL DEFAULT 0,
  last_error      text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  delivered_at    timestamptz,
  UNIQUE (incident_id, event)
);
CREATE INDEX deliveries_due ON deliveries (next_attempt_at) WHERE status = 'pending';
