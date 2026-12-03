# Service level indicators and objectives

The objectives describe what a user of this system needs: the API answers, targets are checked on time, and notifications arrive quickly. They apply to each environment separately, over a window of 30 days (the retention of Prometheus).

| Objective | SLI (good events / all events) | Target | Error budget per 30 days | Recording rule |
|---|---|---|---|---|
| API availability | `/api` requests not answered with 5xx / all `/api` requests | 99.5 % | 0.5 % of requests (as full outage: about 3.6 hours) | `sli:api_availability:ratio_rate5m` |
| Check timeliness | checks started within 5 s of their scheduled time / all checks | 95 % | 5 % of checks | `sli:check_timeliness:ratio_rate5m` |
| Delivery timeliness | notifications delivered within 60 s of their creation / delivered plus given up | 99 % | 1 % of notifications | `sli:delivery_timeliness:ratio_rate1h` |

The rules are in [deploy/monitoring/prometheus/rules.yml](../deploy/monitoring/prometheus/rules.yml). They show short windows (5 minutes or 1 hour) for the dashboard; the 30 day compliance of an objective is the same expression with a `[30d]` range.

## Why these numbers

- 99.5 %: one operator, one database instance and no on-call rota. A higher target could not be kept honestly.
- 5 s: the shortest check interval is 5 s, so a check that is later than that has effectively missed a turn.
- 60 s: a healthy delivery takes about a second. 60 s leaves room for the first three retries (5, 10 and 20 s).

## Limits of the indicators

- Availability is measured inside the API. If the API is down entirely, there are no requests to count; the `TargetDown` alert covers that case, not the SLI.
- Notification receivers belong to the user. A broken receiver spends the delivery budget although this system behaves correctly; the dashboard's outcome panel helps to tell the two apart.
- A notification retried manually after being given up counts twice: once as given up and once with its full age.
- With little traffic a single event moves a short-window ratio a lot.

## Alerts and what to do

| Alert | Meaning | First steps |
|---|---|---|
| `TargetDown` | a pod of the application cannot be scraped | `kubectl get pods -n monitor-<environment>`, then `kubectl describe` and the logs |
| `NoWorkerReporting` | no worker in the environment reports: nothing is checked | check the worker Deployment; a recent release can be reverted in Git |
| `ChecksFallingBehind` | the most overdue check is more than 60 s late | many unresponsive targets, too few workers or a slow database; raise `CHECK_CONCURRENCY` or replicas |
| `NotificationDeadLettered` | a notification was given up after all retries | read `last_error` in `GET /api/deliveries`, fix the receiver, then `POST /api/deliveries/:id/retry` |
| `DatabaseUnreachable` | workers cannot query PostgreSQL | check the `postgres` pod and its volume |
| `ApiErrorBudgetBurn` | the API fails often enough to use up the monthly budget in about two days | look at 5xx responses in the logs, roll back the last release if it coincides |

Alerts are visible in the dashboard and in Prometheus. They are not sent anywhere yet (there is no Alertmanager).
