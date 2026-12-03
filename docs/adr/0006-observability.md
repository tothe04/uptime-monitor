# 0006: Prometheus and Grafana from Git; logs stay on standard output

## Context
An operator must see whether the system does its job (checks on time, notifications delivered), find out why not, and be warned. One person operates it on one machine with about 8 GB for containers.

## Decision
- The API and the worker expose Prometheus metrics on a separate port (9100) that no Service publishes. The worker's metrics also report the state of the queues, read from the database at each scrape.
- **Prometheus** scrapes the pods and evaluates the SLI recording rules and alerts. **Grafana** shows them; its data source and dashboard are files in Git.
- Plain manifests with Kustomize instead of the kube-prometheus-stack chart: two components that can be read completely.
- **Logs:** both processes write one JSON object per line with `time`, `level` and `msg` to standard output; probe requests are only logged when they fail. They are read with `kubectl logs` or `docker compose logs`. A log store (Loki with Grafana Alloy) was built and tried, then removed: for a handful of pods of one operator it added two components to run and explain without answering a question the metrics and `kubectl logs` do not.
- Grafana is reachable only by port forwarding, allows anonymous read-only access and has no administrator account.
- The worker has a liveness endpoint that fails when one of its loops has been silent for 60 s. A database outage does not count: restarting the worker would not help.

## Consequences
- Logs of a replaced pod are gone, and there is no search across pods. If that is needed, a log store has to be added.
- Metrics are kept for 30 days on one volume in the cluster and disappear with it.
- Alerts are only visible, not delivered; adding Alertmanager would be the next step.
- Every worker reports the same queue gauges; queries must aggregate with `max`.
- Monitoring runs in the same cluster as what it watches, so it cannot report the loss of the whole cluster.
- A probe or setting that needs new application code must reach an environment only after the image that has that code. Configuration in `deploy/base` applies to both environments at once, while images are promoted one environment at a time.
