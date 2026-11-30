<script lang="ts">
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { notifyFormResult } from './form-feedback.js';
  import { toast } from 'svelte-sonner';
  import * as Card from '#lib/components/ui/card/index.ts';
  import { Button } from '#lib/components/ui/button/index.ts';
  import { Field, FieldGroup, FieldLabel } from '#lib/components/ui/field/index.ts';
  import { Input } from '#lib/components/ui/input/index.ts';
  import * as Tabs from '#lib/components/ui/tabs/index.ts';

  let {
    greeting,
    ldap = false,
    message,
  }: { greeting: { lang: string; text: string }; ldap?: boolean; message?: string } = $props();
  const id = $props.id();
  // Directory accounts are the common case once LDAP is configured.
  let method = $state(untrack(() => (ldap ? 'ldap' : 'local')));
</script>

<Card.Root class="mx-auto w-full max-w-sm">
  <Card.Header>
    <p class="text-sm font-medium">CBP</p>
    <Card.Title class="text-left font-sans text-2xl" lang={greeting.lang} dir="auto">
      {greeting.text}
    </Card.Title>
    <Card.Description>
      {method === 'ldap'
        ? 'Enter your directory username and password.'
        : 'Enter your username or email and password.'}
    </Card.Description>
  </Card.Header>
  <Card.Content>
    <form
      method="POST"
      use:enhance={() =>
        async ({ result, update }) => {
          await update();
          if (result.type === 'redirect') toast.success('Signed in.');
          else notifyFormResult(result, {});
        }}
    >
      <FieldGroup>
        {#if ldap}
          <Tabs.Root bind:value={method}>
            <Tabs.List class="w-full" aria-label="Sign-in method">
              <Tabs.Trigger value="ldap">Directory (LDAP)</Tabs.Trigger>
              <Tabs.Trigger value="local">Local account</Tabs.Trigger>
            </Tabs.List>
          </Tabs.Root>
          <input type="hidden" name="method" value={method} />
        {/if}
        <Field>
          <FieldLabel for="identifier-{id}" required>
            {method === 'ldap' ? 'Username' : 'Username or email'}
          </FieldLabel>
          <Input
            id="identifier-{id}"
            name="identifier"
            type="text"
            autocomplete="username"
            autocapitalize="none"
            spellcheck={false}
            required
          />
        </Field>
        <Field>
          <FieldLabel for="password-{id}" required>Password</FieldLabel>
          <Input
            id="password-{id}"
            name="password"
            type="password"
            autocomplete="current-password"
            required
          />
        </Field>
        <Field>
          <Button type="submit" class="w-full">Sign in</Button>
        </Field>
      </FieldGroup>
    </form>
  </Card.Content>
</Card.Root>
