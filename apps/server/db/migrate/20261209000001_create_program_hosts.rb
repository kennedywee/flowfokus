# A program has zero or more hosts. Each host is a staff membership of the
# same organization.
#
# WHY: The previous server still writes programs.host_name during a release,
# so the column stays. Program ignores it. A later release can drop it.
class CreateProgramHosts < ActiveRecord::Migration[8.1]
  def up
    add_index :organization_memberships, [ :id, :organization_id ], unique: true

    create_table :program_hosts, id: :uuid do |t|
      t.uuid :organization_id, null: false
      t.uuid :program_id, null: false
      t.uuid :organization_membership_id, null: false
      t.integer :position, null: false, default: 0
      t.timestamps
      t.index [ :program_id, :organization_membership_id ], unique: true
      t.index :organization_membership_id
    end
    add_foreign_key :program_hosts, :organizations
    add_foreign_key :program_hosts, :programs, column: [ :program_id, :organization_id ],
      primary_key: [ :id, :organization_id ], on_delete: :cascade
    add_foreign_key :program_hosts, :organization_memberships, column: [ :organization_membership_id, :organization_id ],
      primary_key: [ :id, :organization_id ]

    execute <<~SQL
      INSERT INTO program_hosts (organization_id, program_id, organization_membership_id, position, created_at, updated_at)
        SELECT DISTINCT ON (p.id) p.organization_id, p.id, m.id, 0, now(), now()
        FROM programs p
        JOIN organization_memberships m ON m.organization_id = p.organization_id AND m.workos_deleted_at IS NULL
        JOIN users u ON u.id = m.user_id
        WHERE p.host_name IS NOT NULL
          AND lower(p.host_name) IN (lower(u.first_name), lower(concat_ws(' ', u.first_name, u.last_name)))
        ORDER BY p.id, m.created_at;
    SQL
  end

  def down
    drop_table :program_hosts
    remove_index :organization_memberships, [ :id, :organization_id ]
  end
end
