import { resolve } from '$app/paths';
import { error, fail, redirect, type ServerLoadEvent } from '@sveltejs/kit';
import {
  findCertificate,
  findCertificateDomain,
  findCertificateVersion,
  listHostOptions,
  removeCertificate,
  updateCertificateChain,
} from '@cbp/database/inventory';
import { parseCertificateChain, readCertificateChain } from '#lib/server/certificate-chain.js';
import { deployCertificateAction, loadAgentDeployments } from '#lib/server/agent-deployment.js';
import { getDatabase } from '#lib/server/database.js';
import { dateFormatter } from '#lib/server/date-formatter.js';
import { readDeploymentKey } from '#lib/server/deployment-key.js';
import { boundAnsibleCredential } from '#lib/server/ansible-credentials.js';
import {
  deleteSavedCredential,
  hasSavedCredential,
  savedCredentialsAvailable,
} from '#lib/server/deployment-secrets.js';
import { hasTrustedTransport } from '#lib/server/trusted-transport.js';
import {
  linkDeploymentAction,
  removeDeploymentAction,
  updateDeploymentEndpointAction,
} from '#lib/server/deployment-actions.js';
import { displayCertificateDomain } from '../display-domain.js';
import { expiryStatus } from '../expiry.js';
import { assetViewer, hasPermission } from '#lib/server/access-control.js';
import { setOwnersAction } from '#lib/server/asset-owner-action.js';
import { listAssetOwners, listOwnerOptions } from '@cbp/database/asset-owners';
import {
  acmeIssuer,
  renewalAvailable,
  renewCertificateNow,
  selfSignedRenewalAvailable,
} from '#lib/server/lets-encrypt.js';
import { letsEncryptNames } from '#lib/server/renewal-names.js';
import {
  selfSignedCertificateNames,
  selfSignedIssuer,
} from '#lib/server/self-signed-certificate.js';
import { findRenewalSource, setAutoDeploy, setAutoRenew } from '@cbp/database/renewals';
import type { Actions, RequestEvent } from './$types';

// Typed on any route with an `id` param so /certificates/[id]/deploy can reuse it.
export const load = async (event: ServerLoadEvent<{ id: string }>) => {
  const { params, cookies, depends } = event;
  depends('cbp:agent-deployments');
  const database = getDatabase();
  const viewer = assetViewer(event.locals.user);
  const certificate = await findCertificate(database, params.id, viewer);
  if (!certificate) error(404, 'Certificate not found');
  const selfSigned = certificate.issuer === selfSignedIssuer;
  const letsEncrypt = certificate.issuer.includes(acmeIssuer);
  const renewalNames = selfSigned
    ? selfSignedCertificateNames(certificate.domain, certificate.fullchain)
    : letsEncrypt
      ? letsEncryptNames(certificate.domain, certificate.fullchain, acmeIssuer)
      : null;
  const renewalAvailableForCertificate = selfSigned ? selfSignedRenewalAvailable : renewalAvailable;
  const nextRenewal = certificate.autoRenew
    ? new Date(
        Math.max(
          certificate.validFrom.getTime() +
            (certificate.validUntil.getTime() - certificate.validFrom.getTime()) * (2 / 3),
          certificate.renewalRetryAt?.getTime() ?? 0,
        ),
      )
    : null;
  const canManageRenewals = hasPermission(event.locals.user, 'renewals.manage');
  const format = dateFormatter(cookies.get('cbp-time-zone'));
  const timestamp = (date: Date | null) =>
    date ? { iso: date.toISOString(), label: format.format(date) } : null;
  const canManageCredentials = hasPermission(event.locals.user, 'credentials.manage');
  const canManageDeployments = hasPermission(event.locals.user, 'deployments.manage');
  const canManageHosts = hasPermission(event.locals.user, 'hosts.manage');
  const canManageCertificates = hasPermission(event.locals.user, 'certificates.manage');
  const [hosts, agentDeployments, owners, ownerOptions] = await Promise.all([
    listHostOptions(database, viewer),
    loadAgentDeployments(
      certificate.deployments.map(({ id }) => id),
      event,
    ),
    listAssetOwners(database, 'certificate', params.id),
    canManageCertificates ? listOwnerOptions(database) : null,
  ]);
  let savedCredentials = { available: false, key: false, ansible: false, error: false };
  let boundCredentials: Record<string, string> = {};
  if (canManageCredentials && savedCredentialsAvailable() && hasTrustedTransport(event)) {
    try {
      const [key, ansible] = await Promise.all([
        hasSavedCredential('certificate', params.id),
        hasSavedCredential('ansible', params.id),
      ]);
      savedCredentials = { available: true, key, ansible, error: false };
      const hostIds = [
        ...new Set(
          certificate.deployments
            .filter((deployment) => deployment.method === 'Ansible' && deployment.hostId)
            .map((deployment) => deployment.hostId!),
        ),
      ];
      const bound = await Promise.all(
        hostIds.map(async (hostId) => ({
          hostId,
          credential: await boundAnsibleCredential(hostId),
        })),
      );
      boundCredentials = Object.fromEntries(
        bound
          .filter(({ credential }) => credential)
          .map(({ hostId, credential }) => [hostId, credential!.name]),
      );
    } catch {
      savedCredentials.error = true;
    }
  }
  const {
    fullchain: _fullchain,
    renewalRetryAt: _renewalRetryAt,
    renewalError: _renewalError,
    versions,
    ...certificateDetails
  } = certificate;
  return {
    owners,
    ownerOptions,
    agentDeployments,
    savedCredentials,
    canManageCredentials,
    canDownloadPrivateKey:
      canManageCredentials &&
      hasTrustedTransport(event) &&
      (certificate.hasRenewalKey || savedCredentials.key),
    canManageDeployments,
    canManageHosts,
    canManageCertificates,
    canManageRenewals,
    boundCredentials,
    hostOptions: hosts.map(({ id, name, hostname }) => ({
      id,
      label: hostname && hostname !== name ? `${hostname} (${name})` : name,
    })),
    certificate: {
      ...certificateDetails,
      renewal: {
        provider: selfSigned ? 'Self-signed' : letsEncrypt ? 'Let’s Encrypt' : null,
        eligible: Boolean(renewalNames && certificate.fingerprint),
        canAutoRenew:
          Boolean(renewalNames && certificate.fingerprint) &&
          (!selfSigned || certificate.hasRenewalKey),
        available: renewalAvailableForCertificate,
        error: certificate.renewalError,
        nextAttempt: nextRenewal?.toISOString() ?? null,
        nextAttemptLabel: nextRenewal ? format.format(nextRenewal) : null,
      },
      displayDomain: displayCertificateDomain(certificate.domain, certificate.sans),
      status: expiryStatus(certificate.validFrom, certificate.validUntil),
      validFrom: certificate.validFrom.toISOString(),
      validFromLabel: format.format(certificate.validFrom),
      validUntil: certificate.validUntil.toISOString(),
      validUntilLabel: format.format(certificate.validUntil),
      versions: versions.map(({ id, fullchain, replacedAt, hasKey }) => {
        const chain = parseCertificateChain(fullchain);
        const metadata = 'message' in chain ? null : chain.metadata;
        return {
          id,
          hasKey,
          replacedAtLabel: format.format(replacedAt),
          serial: metadata?.serial ?? 'Unreadable certificate',
          fingerprint: metadata?.fingerprint ?? null,
          validUntilLabel: metadata ? format.format(metadata.validUntil) : null,
        };
      }),
      deployments: certificate.deployments.map((deployment) => ({
        ...deployment,
        servedCertificateExpiresAt: timestamp(
          deployment.hostId ? deployment.servedCertificateExpiresAt : null,
        ),
        servedCertificateObservedAt: timestamp(
          deployment.hostId ? deployment.servedCertificateObservedAt : null,
        ),
      })),
    },
  };
};

async function changeRenewal(event: RequestEvent, enabled: boolean) {
  const { locals, params } = event;
  if (!hasPermission(locals.user, 'renewals.manage'))
    return fail(403, {
      renewalError: 'Renewal management permission is required.',
    });

  const database = getDatabase();
  let fingerprint: string | undefined;
  if (enabled) {
    const source = await findRenewalSource(database, params.id);
    if (!source) error(404, 'Certificate not found');
    const selfSigned = source.issuer === selfSignedIssuer;
    const available = selfSigned ? selfSignedRenewalAvailable : renewalAvailable;
    if (!available)
      return fail(503, {
        renewalError: selfSigned
          ? 'A 32-character server secret is required for renewal.'
          : 'Configure Let’s Encrypt on the server first.',
      });
    const eligible = selfSigned
      ? source.hasRenewalKey && Boolean(selfSignedCertificateNames(source.domain, source.fullchain))
      : source.issuer.includes(acmeIssuer) &&
        Boolean(letsEncryptNames(source.domain, source.fullchain, acmeIssuer));
    if (!eligible || !source.fingerprint)
      return fail(400, {
        renewalError: selfSigned
          ? 'This self-signed certificate needs a valid fullchain and stored private key for automatic renewal.'
          : 'This certificate needs an eligible Let’s Encrypt fullchain.',
      });
    fingerprint = source.fingerprint;
  }

  const [updated] = await setAutoRenew(database, params.id, enabled, fingerprint);
  if (!updated)
    return fail(409, {
      renewalError: 'The certificate or its renewal setting changed. Refresh and try again.',
    });
  locals.auditTargetId = params.id;
  redirect(303, resolve('/certificates/[id]', { id: params.id }));
}

async function changeAutoDeploy(event: RequestEvent, enabled: boolean) {
  const { locals, params } = event;
  // Auto-deploy sends each renewed private key to the linked hosts.
  if (
    !hasPermission(locals.user, 'deployments.manage') ||
    !hasPermission(locals.user, 'credentials.manage')
  )
    return fail(403, {
      renewalError: 'Deployment and credential management permissions are required.',
    });
  const [updated] = await setAutoDeploy(getDatabase(), params.id, enabled);
  if (!updated)
    return fail(409, {
      renewalError: 'The certificate or its deployment setting changed. Refresh and try again.',
    });
  locals.auditTargetId = params.id;
  redirect(303, resolve('/certificates/[id]', { id: params.id }));
}

async function renewNow(event: RequestEvent) {
  const { locals, params, platform, request, setHeaders } = event;
  if (!hasPermission(locals.user, 'renewals.manage'))
    return fail(403, {
      renewalError: 'Renewal management permission is required.',
    });
  setHeaders({ 'cache-control': 'no-store' });
  platform?.server?.timeout(request, 0);
  const source = await findRenewalSource(getDatabase(), params.id);
  if (!source) error(404, 'Certificate not found');
  let privateKey: string | undefined;
  if (source.issuer === selfSignedIssuer) {
    if (!hasTrustedTransport(event))
      return fail(400, {
        renewalError:
          'Use a trusted HTTPS connection to renew and receive the rotated private key.',
      });
    const fields = await request.formData().catch(() => null);
    const upload = fields?.get('privateKey');
    const hasUpload = upload instanceof File && upload.size > 0;
    // Renewing from the stored key returns a new private key to the browser.
    if (!hasUpload && !hasPermission(locals.user, 'credentials.manage'))
      return fail(403, {
        renewalError:
          'Credential management permission is required to renew with the stored key. Upload the current private key instead.',
      });
    if (!source.hasRenewalKey || hasUpload) {
      if (!source.fullchain)
        return fail(409, { renewalError: 'This certificate has no fullchain.' });
      if (!fields) return fail(400, { renewalError: 'Upload the matching private key.' });
      const key = await readDeploymentKey(fields, source.fullchain);
      if ('message' in key) return fail(400, { renewalError: key.message });
      privateKey = key.pem;
    }
  }
  const result = await renewCertificateNow(params.id, hasPermission(locals.user, 'sudo'), privateKey);
  if (!result.ok) return fail(result.status, { renewalError: result.message });
  locals.auditTargetId = params.id;
  return {
    renewalResult: {
      ...('privateKey' in result ? { privateKey: result.privateKey } : {}),
      ...('warning' in result && result.warning ? { warning: result.warning } : {}),
    },
  };
}

export const actions: Actions = {
  enableRenewal: (event) => changeRenewal(event, true),
  disableRenewal: (event) => changeRenewal(event, false),
  enableAutoDeploy: (event) => changeAutoDeploy(event, true),
  disableAutoDeploy: (event) => changeAutoDeploy(event, false),
  renewNow,
  deleteCredential: async (event) => {
    if (!hasPermission(event.locals.user, 'credentials.manage'))
      return fail(403, { credentialError: 'Credential management permission is required.' });
    if (!hasTrustedTransport(event))
      return fail(403, { credentialError: 'A trusted connection is required.' });
    const kind = (await event.request.formData()).get('kind');
    if (kind !== 'certificate' && kind !== 'ansible')
      return fail(400, { credentialError: 'Invalid credential type.' });
    if (!(await findCertificateDomain(getDatabase(), event.params.id)))
      error(404, 'Certificate not found');
    try {
      await deleteSavedCredential(kind, event.params.id);
    } catch {
      return fail(503, { credentialError: 'Could not delete the credential from Vault.' });
    }
    return {
      credentialMessage:
        kind === 'certificate' ? 'Private key removed from Vault.' : 'Saved credential deleted.',
    };
  },
  setOwners: async ({ locals, params, request }) => {
    if (!(await findCertificateDomain(getDatabase(), params.id)))
      error(404, 'Certificate not found');
    return setOwnersAction(locals, 'certificate', params.id, await request.formData());
  },
  deploy: (event) => deployCertificateAction(event, event.params.id),
  deployAnsible: (event) => deployCertificateAction(event, event.params.id, 'Ansible'),
  deployMixed: (event) => deployCertificateAction(event, event.params.id, null),
  linkDeployment: ({ locals, params, request }) =>
    linkDeploymentAction(request, { certificateId: params.id }, assetViewer(locals.user)),
  updateEndpoint: ({ locals, params, request }) =>
    updateDeploymentEndpointAction(
      request,
      { certificateId: params.id },
      assetViewer(locals.user),
    ),
  removeDeployment: ({ locals, params, request }) =>
    removeDeploymentAction(request, { certificateId: params.id }, assetViewer(locals.user)),
  updateChain: async ({ params, request }) => {
    const database = getDatabase();
    const domain = await findCertificateDomain(database, params.id);
    if (!domain) error(404, 'Certificate not found');

    const chain = await readCertificateChain(await request.formData());
    if ('message' in chain) return fail(400, { message: chain.message });
    if (!chain.covers(domain)) {
      return fail(400, {
        message: 'The replacement certificate does not cover this hostname.',
      });
    }

    const updated = await updateCertificateChain(database, params.id, chain.metadata);
    if (updated === 'duplicate')
      return fail(409, {
        message: 'The replacement is already registered on another record.',
      });
    if (!updated) error(404, 'Certificate not found');
    redirect(303, resolve('/certificates/[id]', { id: params.id }));
  },
  restoreChain: async ({ params, request }) => {
    const versionId = (await request.formData()).get('versionId');
    const gone = fail(409, {
      restoreError: 'This version is no longer available. Refresh and try again.',
    });
    if (typeof versionId !== 'string') return gone;
    const database = getDatabase();
    const version = await findCertificateVersion(database, params.id, versionId);
    if (!version) return gone;
    const chain = parseCertificateChain(version.fullchain);
    if ('message' in chain || !chain.covers(version.domain)) {
      return fail(400, {
        restoreError: 'The saved fullchain is invalid for this hostname.',
      });
    }
    const restored = await updateCertificateChain(
      database,
      params.id,
      { ...chain.metadata, fullchain: version.fullchain },
      versionId,
    );
    if (restored === 'duplicate')
      return fail(409, {
        restoreError: 'The saved certificate is already registered on another record.',
      });
    if (restored === 'changed') return gone;
    if (!restored) error(404, 'Certificate not found');
    return {
      restoreMessage: version.hasKey
        ? `Restored serial ${chain.metadata.serial} with its private key. Deploy it to update your hosts.`
        : `Restored serial ${chain.metadata.serial}. No private key was saved for it, so supply the matching key when deploying.`,
    };
  },
  remove: async ({ params }) => {
    if (savedCredentialsAvailable()) {
      try {
        if (
          (await hasSavedCredential('certificate', params.id)) ||
          (await hasSavedCredential('ansible', params.id))
        )
          return fail(409, {
            message: 'Delete the saved Vault credentials before removing this certificate.',
          });
      } catch {
        return fail(503, {
          message:
            'Vault must be available to check saved credentials before removing this certificate.',
        });
      }
    }
    if (!(await removeCertificate(getDatabase(), params.id))) error(404, 'Certificate not found');
    redirect(303, resolve('/certificates'));
  },
};
