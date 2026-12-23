-- The previous Worker still reads `gym_site`, so its rows stay until a later release.
INSERT OR IGNORE INTO `features` (`id`, `organization_id`, `key`, `state`, `enabled`, `created_at`, `updated_at`)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-a' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), `organization_id`, 'site', `state`, `enabled`, `created_at`, `updated_at`
FROM `features`
WHERE `key` = 'gym_site';
