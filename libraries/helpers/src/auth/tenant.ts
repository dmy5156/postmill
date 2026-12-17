type Credential = {
  organizationId: string;
  organization: { id: string };
  user: {
    activated: boolean;
    organizations: Array<{
      organizationId: string;
      disabled: boolean;
      roleRef: { key: string } | null;
    }>;
  };
};

export function credentialRole(key: Credential | null) {
  if (!key?.user?.activated || key.organization?.id !== key.organizationId) return null;
  return key.user.organizations.find(m =>
    m.organizationId === key.organizationId && m.disabled === false
  )?.roleRef?.key || null;
}

export function matchesInvite(invite: { email?: string }, email: string) {
  // Untargeted invitations are intentionally transferable.
  return !invite.email || (typeof invite.email === 'string' && !!email &&
    invite.email.trim().toLowerCase() === email.trim().toLowerCase());
}

type Channel = { id: string; organizationId: string };

export function assertPublishScope(channel: Channel, posts: { organizationId: string; integrationId: string }[]) {
  if (!channel.id || !channel.organizationId || !posts.length ||
      posts.some(p => p.organizationId !== channel.organizationId || p.integrationId !== channel.id)) {
    throw new Error('Queued posts do not belong to this channel');
  }
}

export async function currentChannel<T extends Channel & { disabled: boolean; refreshNeeded?: boolean; deletedAt: Date | null }>(
  queued: Channel,
  load: (org: string, id: string) => Promise<T | null>,
): Promise<T> {
  if (!queued.id || !queued.organizationId) throw new Error('Missing channel identity');
  const channel = await load(queued.organizationId, queued.id);
  if (!channel || channel.organizationId !== queued.organizationId || channel.id !== queued.id ||
      channel.disabled || channel.refreshNeeded || channel.deletedAt) {
    throw new Error('Channel unavailable');
  }
  return channel;
}
