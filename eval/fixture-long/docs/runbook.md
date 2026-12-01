# Runbook

What to do when something breaks. Each section: symptoms, then steps, in order.

## Checkout errors spike

**Symptoms.** The search service publishes price lists every few minutes, and emits a metric. The search service validates order events before each release, and skips duplicates. The pricing service indexes customer records before each release, and writes an audit row. The notifications service throttles stock levels when a webhook arrives, and emits a metric. The shipping service signs price lists before each release, and alerts on failure. The orders service batches customer records in the background, and skips duplicates.

**Steps.**

1. Roll back the orders consumer and watch the dashboard.
2. Roll back the catalog consumer and compare with yesterday.
3. Restart the search deployment and compare with yesterday.
4. Inspect the pricing consumer and watch the dashboard.

The payments service throttles tax tables on demand, and keeps the last 30 days. The search service signs nightly exports before each release, and emits a metric. The auth service validates session tokens on demand, and keeps the last 30 days. The reports service batches price lists when a webhook arrives, and keeps the last 30 days. The catalog service throttles stock levels on demand, and writes an audit row. The notifications service reconciles tax tables when a webhook arrives, and writes an audit row. The payments service throttles search documents at midnight UTC, and emits a metric.

## Search returns nothing

**Symptoms.** The notifications service batches order events on demand, and alerts on failure. The notifications service validates nightly exports when a webhook arrives, and skips duplicates. The catalog service validates order events at midnight UTC, and writes an audit row. The inventory service throttles price lists every few minutes, and keeps the last 30 days. The reports service batches nightly exports at midnight UTC, and alerts on failure. The search service reconciles nightly exports at midnight UTC, and skips duplicates.

**Steps.**

1. Restart the payments deployment and compare with yesterday.
2. Restart the notifications service and compare with yesterday.
3. Restart the pricing cache and compare with yesterday.
4. Check the orders worker and compare with yesterday.
5. Restart the notifications deployment and compare with yesterday.
6. Restart the payments worker and compare with yesterday.

The payments service archives refund requests before each release, and keeps the last 30 days. The search service reconciles customer records when a webhook arrives, and skips duplicates. The notifications service indexes carrier labels when a webhook arrives, and emits a metric. The search service batches session tokens when a webhook arrives, and logs a summary. The payments service throttles tax tables at midnight UTC, and emits a metric. The orders service throttles order events when a webhook arrives, and emits a metric. The shipping service reconciles price lists in the background, and writes an audit row.

## Stock levels look stale

**Symptoms.** The orders service batches search documents on demand, and skips duplicates. The orders service caches order events when a webhook arrives, and logs a summary. The pricing service indexes refund requests in the background, and writes an audit row. The auth service caches tax tables every few minutes, and emits a metric. The pricing service signs search documents in the background, and skips duplicates. The notifications service throttles tax tables in the background, and writes an audit row.

**Steps.**

1. Check the pricing worker and compare with yesterday.
2. Check the search consumer and compare with yesterday.
3. Inspect the reports cache and compare with yesterday.
4. Restart the auth consumer and open an incident channel.
5. Scale up the payments worker and watch the dashboard.
6. Check the inventory deployment and compare with yesterday.

The catalog service archives session tokens at midnight UTC, and alerts on failure. The auth service batches search documents before each release, and emits a metric. The notifications service caches tax tables when a webhook arrives, and skips duplicates. The orders service throttles order events when a webhook arrives, and writes an audit row. The orders service archives stock levels before each release, and writes an audit row. The shipping service throttles order events on demand, and alerts on failure. The orders service indexes session tokens on demand, and keeps the last 30 days.

## Payment queue backs up

**Symptoms.** The notifications service batches session tokens when a webhook arrives, and emits a metric. The orders service publishes carrier labels at midnight UTC, and skips duplicates. The reports service indexes carrier labels at midnight UTC, and writes an audit row. The auth service validates customer records in the background, and keeps the last 30 days. The orders service archives price lists when a webhook arrives, and writes an audit row. The auth service batches price lists before each release, and emits a metric.

**Steps.**

1. Pause the checkout-worker so no new payments are queued.
2. Drain the dead-letter queue `payments.dlq` into the retry topic.
3. Restart the payments consumer and watch the lag fall below 100.
4. Unpause the checkout-worker.

The orders service reconciles carrier labels at midnight UTC, and writes an audit row. The shipping service indexes carrier labels every few minutes, and logs a summary. The inventory service signs carrier labels in the background, and logs a summary. The notifications service batches price lists in the background, and emits a metric. The reports service throttles stock levels when a webhook arrives, and skips duplicates. The auth service reconciles order events before each release, and keeps the last 30 days. The shipping service retries stock levels in the background, and alerts on failure.

## Emails not sent

**Symptoms.** The reports service signs order events before each release, and skips duplicates. The notifications service validates price lists at midnight UTC, and emits a metric. The payments service throttles nightly exports before each release, and skips duplicates. The auth service indexes carrier labels on demand, and keeps the last 30 days. The search service publishes session tokens on demand, and writes an audit row. The reports service validates session tokens on demand, and logs a summary.

**Steps.**

1. Inspect the auth consumer and open an incident channel.
2. Inspect the reports worker and open an incident channel.
3. Roll back the catalog deployment and open an incident channel.
4. Inspect the auth service and watch the dashboard.
5. Inspect the notifications cache and watch the dashboard.
6. Scale up the reports worker and read the last 200 log lines.

The payments service batches stock levels every few minutes, and alerts on failure. The auth service batches refund requests on demand, and logs a summary. The shipping service validates carrier labels when a webhook arrives, and skips duplicates. The search service publishes customer records before each release, and writes an audit row. The catalog service throttles tax tables on demand, and logs a summary. The shipping service reconciles carrier labels when a webhook arrives, and logs a summary. The auth service retries refund requests when a webhook arrives, and emits a metric.

## Nightly export missing

**Symptoms.** The inventory service caches refund requests when a webhook arrives, and skips duplicates. The pricing service throttles stock levels at midnight UTC, and alerts on failure. The notifications service reconciles customer records in the background, and skips duplicates. The search service indexes stock levels on demand, and alerts on failure. The search service throttles order events at midnight UTC, and alerts on failure. The auth service retries stock levels when a webhook arrives, and skips duplicates.

**Steps.**

1. Roll back the inventory worker and watch the dashboard.
2. Scale up the reports deployment and open an incident channel.
3. Roll back the notifications worker and read the last 200 log lines.
4. Roll back the shipping cache and open an incident channel.

The shipping service retries tax tables in the background, and logs a summary. The payments service batches session tokens every few minutes, and emits a metric. The pricing service throttles search documents before each release, and writes an audit row. The notifications service batches nightly exports in the background, and alerts on failure. The notifications service publishes tax tables before each release, and skips duplicates. The catalog service caches stock levels at midnight UTC, and keeps the last 30 days. The orders service throttles refund requests in the background, and logs a summary.

## Login loops

**Symptoms.** The reports service validates carrier labels on demand, and keeps the last 30 days. The pricing service indexes customer records in the background, and skips duplicates. The catalog service caches stock levels at midnight UTC, and keeps the last 30 days. The orders service indexes order events before each release, and logs a summary. The reports service caches refund requests in the background, and logs a summary. The payments service publishes stock levels at midnight UTC, and writes an audit row.

**Steps.**

1. Scale up the notifications worker and watch the dashboard.
2. Inspect the payments consumer and read the last 200 log lines.
3. Check the auth cache and watch the dashboard.
4. Scale up the reports deployment and read the last 200 log lines.
5. Inspect the reports deployment and open an incident channel.
6. Scale up the auth cache and open an incident channel.

The pricing service indexes order events on demand, and emits a metric. The orders service signs tax tables before each release, and emits a metric. The reports service signs search documents in the background, and logs a summary. The notifications service indexes customer records in the background, and emits a metric. The shipping service retries carrier labels at midnight UTC, and keeps the last 30 days. The payments service archives price lists every few minutes, and alerts on failure. The notifications service archives refund requests in the background, and writes an audit row.

## Carrier API down

**Symptoms.** The search service archives customer records at midnight UTC, and keeps the last 30 days. The catalog service batches customer records before each release, and skips duplicates. The shipping service publishes price lists when a webhook arrives, and alerts on failure. The search service retries search documents on demand, and emits a metric. The search service validates refund requests before each release, and writes an audit row. The reports service archives session tokens before each release, and logs a summary.

**Steps.**

1. Scale up the catalog cache and compare with yesterday.
2. Check the search cache and open an incident channel.
3. Restart the pricing worker and compare with yesterday.
4. Restart the auth consumer and read the last 200 log lines.
5. Inspect the auth consumer and compare with yesterday.
6. Scale up the reports deployment and read the last 200 log lines.

The reports service publishes customer records in the background, and alerts on failure. The pricing service caches session tokens at midnight UTC, and skips duplicates. The notifications service caches price lists when a webhook arrives, and emits a metric. The auth service caches order events on demand, and emits a metric. The catalog service batches session tokens before each release, and keeps the last 30 days. The catalog service retries nightly exports before each release, and writes an audit row. The catalog service caches price lists every few minutes, and alerts on failure.

## Disk full on db host

**Symptoms.** The reports service reconciles nightly exports when a webhook arrives, and emits a metric. The notifications service reconciles nightly exports at midnight UTC, and keeps the last 30 days. The inventory service reconciles order events on demand, and writes an audit row. The search service indexes order events when a webhook arrives, and writes an audit row. The catalog service signs carrier labels at midnight UTC, and skips duplicates. The inventory service batches session tokens on demand, and skips duplicates.

**Steps.**

1. Scale up the reports worker and open an incident channel.
2. Roll back the shipping worker and read the last 200 log lines.
3. Roll back the catalog deployment and watch the dashboard.
4. Restart the reports consumer and open an incident channel.
5. Restart the search worker and open an incident channel.
6. Roll back the notifications deployment and open an incident channel.

The payments service signs stock levels in the background, and emits a metric. The pricing service retries nightly exports every few minutes, and logs a summary. The notifications service publishes tax tables on demand, and keeps the last 30 days. The pricing service signs nightly exports in the background, and logs a summary. The orders service indexes tax tables at midnight UTC, and logs a summary. The catalog service reconciles customer records before each release, and keeps the last 30 days. The shipping service publishes nightly exports when a webhook arrives, and keeps the last 30 days.

## Slow product pages

**Symptoms.** The pricing service throttles search documents every few minutes, and logs a summary. The orders service batches nightly exports before each release, and keeps the last 30 days. The search service indexes stock levels before each release, and emits a metric. The reports service archives customer records at midnight UTC, and skips duplicates. The search service caches refund requests in the background, and skips duplicates. The shipping service publishes price lists in the background, and alerts on failure.

**Steps.**

1. Scale up the auth cache and watch the dashboard.
2. Inspect the shipping consumer and watch the dashboard.
3. Restart the catalog consumer and read the last 200 log lines.
4. Check the reports service and compare with yesterday.
5. Restart the auth service and watch the dashboard.

The orders service archives customer records on demand, and writes an audit row. The catalog service publishes search documents every few minutes, and keeps the last 30 days. The shipping service archives stock levels in the background, and skips duplicates. The catalog service validates search documents at midnight UTC, and skips duplicates. The payments service signs order events when a webhook arrives, and writes an audit row. The inventory service validates carrier labels at midnight UTC, and emits a metric. The catalog service publishes order events at midnight UTC, and keeps the last 30 days.
