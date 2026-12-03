<script lang="ts">
  import { resolve } from '$app/paths';
  import AlertSeverityBadge from '#lib/components/svelte/alert-severity-badge.svelte';
  import { Button } from '#lib/components/ui/button/index.ts';

  // Keep in sync with reconcileAlerts in packages/database/src/alerts.ts.
  const groups = [
    {
      id: 'certificate-expiry',
      label: 'Certificate expiry',
      source: 'Every certificate in the inventory, by its expiry date.',
      resolves: 'The certificate is renewed or replaced so it is valid for more than 60 days, or it is removed from the inventory.',
      receivers: 'Channels for all alerts, and channels bound to that certificate.',
      rules: [
        {
          severity: 'Info',
          trigger: 'Expires in more than 30 days and no more than 60 days.',
          message: 'Certificate for example.com expires within 60 days.',
        },
        {
          severity: 'Warning',
          trigger: 'Expires in more than 7 days and no more than 30 days.',
          message: 'Certificate for example.com expires within 30 days.',
        },
        {
          severity: 'High',
          trigger: 'Expires within 7 days and is still valid.',
          message: 'Certificate for example.com expires within 7 days.',
        },
        {
          severity: 'Critical',
          trigger: 'Has reached its expiry time.',
          message: 'Certificate for example.com has expired.',
        },
      ],
    },
    {
      id: 'endpoint-expiry',
      label: 'Monitored endpoint expiry',
      source:
        'Endpoints added on the Endpoints page, by the last certificate CBP read from them. CBP checks them hourly, and when you add one or select Check now. A failed check keeps the last known expiry.',
      resolves:
        'A check reads a certificate valid for more than 60 days, or the endpoint is removed from monitoring.',
      receivers: 'Channels for all alerts only.',
      rules: [
        {
          severity: 'Info',
          trigger: 'The served certificate expires in more than 30 days and no more than 60 days.',
          message: 'Certificate served by 10.0.0.5:443 (www.example.com) expires within 60 days.',
        },
        {
          severity: 'Warning',
          trigger: 'The served certificate expires in more than 7 days and no more than 30 days.',
          message: 'Certificate served by 10.0.0.5:443 (www.example.com) expires within 30 days.',
        },
        {
          severity: 'High',
          trigger: 'The served certificate expires within 7 days and is still valid.',
          message: 'Certificate served by 10.0.0.5:443 (www.example.com) expires within 7 days.',
        },
        {
          severity: 'Critical',
          trigger: 'The served certificate has reached its expiry time.',
          message: 'Certificate served by 10.0.0.5:443 (www.example.com) has expired.',
        },
      ],
    },
    {
      id: 'endpoint-error',
      label: 'Monitored endpoint check failing',
      source: 'The same hourly and Check now checks of endpoints added on the Endpoints page.',
      resolves:
        'A check connects and gets a trusted certificate that matches the endpoint or its server name, or the endpoint is removed from monitoring.',
      receivers: 'Channels for all alerts only.',
      rules: [
        {
          severity: 'Info',
          trigger:
            'The last check could not connect over TLS, timed out, got no certificate, or got an untrusted or mismatched certificate.',
          message: 'Check of 10.0.0.5:443 (www.example.com) failed: Untrusted: ERR_TLS_CERT_ALTNAME_INVALID.',
        },
      ],
    },
    {
      id: 'renewal-failed',
      label: 'Automatic renewal failed',
      source:
        'Let’s Encrypt and self-signed renewals, from the hourly renewal queue or Renew now. A failed renewal is retried about an hour later.',
      resolves:
        'A renewal succeeds, or automatic renewal is turned off. The alert stays open while a retry is running.',
      receivers: 'Channels for all alerts, and channels bound to that certificate.',
      rules: [
        {
          severity: 'Info',
          trigger:
            'The last renewal attempt failed. Warnings after a successful renewal, such as Vault not being configured, do not alert; they show on the certificate page.',
          message:
            'Automatic renewal for example.com failed: Let’s Encrypt could not issue the certificate. Check DNS and public HTTP access on port 80 for every hostname.',
        },
      ],
    },
    {
      id: 'host-no-reply',
      label: 'Host not replying',
      source:
        'The controller pings every host about every 30 seconds. Hosts are only probed while the controller is running.',
      resolves: 'A later probe gets a reply, or the host is removed.',
      receivers: 'Channels for all alerts only.',
      rules: [
        {
          severity: 'High',
          trigger: 'Three consecutive probes get no reply, about 90 seconds offline.',
          message: 'web-01 has not replied to 3 consecutive probes.',
        },
      ],
    },
    {
      id: 'listener-drift',
      label: 'Listener drift',
      source:
        'Agents check their deployment endpoints during check-ins, about once a minute, and report the certificate each one serves. CBP checks endpoints deployed with Ansible by connecting to the host’s address, hourly and when you select Check now on the Endpoints page. Endpoints marked Manual are not checked.',
      resolves:
        'The endpoint serves the deployed certificate again, for example after a redeploy, or the deployment is removed.',
      receivers: 'Channels for all alerts, and channels bound to that certificate.',
      rules: [
        {
          severity: 'High',
          trigger: 'An endpoint serves a certificate other than the one CBP last deployed there.',
          message: 'web-01 (example.com:443) is not serving the deployed certificate for example.com.',
        },
      ],
    },
  ] as const;

  const sections = [
    ...groups.map(({ id, label }) => ({ id, label })),
    { id: 'lifecycle', label: 'How alerts open and close' },
  ];
</script>

<svelte:head>
  <title>Alert list | CBP</title>
</svelte:head>

<section class="w-full flex-1 px-5 py-6 md:px-8" aria-labelledby="alert-list">
  <header class="mb-7 grid gap-1.5">
    <h1 id="alert-list" class="font-heading text-xl font-semibold">Alert list</h1>
    <p class="text-sm text-muted-foreground">
      Every alert CBP raises, what triggers it, and when it resolves.
    </p>
  </header>

  <div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_11rem] lg:gap-10">
    <nav
      aria-label="On this page"
      class="border-y py-3 text-xs lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:border-y-0 lg:border-s lg:ps-4"
    >
      <p class="mb-2 font-medium">On this page</p>
      <ol class="grid list-decimal gap-2 ps-5">
        {#each sections as section (section.id)}
          <li>
            <a
              href={`#${section.id}`}
              class="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              {section.label}
            </a>
          </li>
        {/each}
      </ol>
    </nav>

    <article class="grid min-w-0 gap-7 text-sm leading-relaxed lg:col-start-1 lg:row-start-1">
      {#each groups as group, index (group.id)}
        <section
          id={group.id}
          aria-labelledby={`${group.id}-heading`}
          class="grid scroll-m-4 gap-3 border-t pt-5"
        >
          <h2 id={`${group.id}-heading`} class="font-heading text-base font-semibold">
            {index + 1}. {group.label}
          </h2>
          <dl class="grid gap-2">
            <div>
              <dt class="font-medium">Checks</dt>
              <dd>{group.source}</dd>
            </div>
            <div>
              <dt class="font-medium">Resolves when</dt>
              <dd>{group.resolves}</dd>
            </div>
            <div>
              <dt class="font-medium">Notifies</dt>
              <dd>{group.receivers}</dd>
            </div>
          </dl>
          <ul class="grid gap-3" aria-label={`${group.label} alerts`}>
            {#each group.rules as rule (rule.message)}
              <li class="grid gap-1.5 border-s-2 ps-3">
                <div class="flex flex-wrap items-center gap-2">
                  <AlertSeverityBadge severity={rule.severity} />
                  <span>{rule.trigger}</span>
                </div>
                <p class="text-xs text-muted-foreground">
                  Example: <span class="wrap-anywhere">{rule.message}</span>
                </p>
              </li>
            {/each}
          </ul>
        </section>
      {/each}

      <section
        id="lifecycle"
        aria-labelledby="lifecycle-heading"
        class="grid scroll-m-4 gap-3 border-t pt-5"
      >
        <h2 id="lifecycle-heading" class="font-heading text-base font-semibold">
          {groups.length + 1}. How alerts open and close
        </h2>
        <ul class="grid list-disc gap-2 ps-5">
          <li>CBP evaluates every rule about once a minute.</li>
          <li>
            Each certificate, endpoint, host, or deployment has at most one open alert per rule. Its
            severity and message update in place, for example from Info to Warning as expiry nears.
          </li>
          <li>
            <strong>Clear</strong> hides an open alert and stops pending notifications. It opens again
            if its severity rises, or if the condition resolves and later recurs.
          </li>
          <li>
            You only see alerts for certificates and hosts you can access. Monitored endpoint alerts
            are visible to everyone.
          </li>
          <li>
            Info alerts are early notices. Set a channel’s minimum severity to Warning or higher to
            leave them out.
          </li>
        </ul>
        <div class="flex flex-wrap gap-2">
          <Button href={resolve('/alerts') + '?status=open'} variant="outline" size="sm">
            View open alerts
          </Button>
          <Button href={resolve('/docs/alert')} variant="outline" size="sm">
            Set up notifications
          </Button>
        </div>
      </section>
    </article>
  </div>
</section>
