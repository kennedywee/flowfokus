# Local seed data. Idempotent: run it as often as you like.
# Refuses to run in production. Production data comes from WorkOS sync and staff.
abort "db/seeds.rb is local seed data and does not run in production." if Rails.env.production?
# Specs build their own data. bin/rails db:prepare seeds new databases, so skip test.
return if Rails.env.test?

require_relative "seeds/history"

demo = Flowfokus::DemoIdentity

# Local staff identities. IDs and emails match workos-emulate.config.yaml at the
# repository root, so emulator sign-ins find these users. Fake data only.
# Kennedy (the fixed demo actor), Aiman, Dana, and the coaches work at Chainsaw only. Rachel works at both gyms.
LOCAL_STAFF = [
  demo::USER,
  { workos_id: "user_rachel", email: "rachel@flowfokus.com", first_name: "Rachel", last_name: "Lim" },
  { workos_id: "user_aiman", email: "aiman@flowfokus.com", first_name: "Aiman", last_name: "Hakim" },
  # A Flowfokus developer. WorkOS gives the Developer role; gyms cannot.
  { workos_id: "user_dana", email: "dana@flowfokus.com", first_name: "Dana", last_name: "Chong" },
  { workos_id: "user_aina", email: "aina@flowfokus.com", first_name: "Aina", last_name: "Razak" },
  { workos_id: "user_farid", email: "farid@flowfokus.com", first_name: "Farid", last_name: "Ismail" },
  { workos_id: "user_ravi", email: "ravi@flowfokus.com", first_name: "Ravi", last_name: "Menon" },
  { workos_id: "user_sharmila", email: "sharmila@flowfokus.com", first_name: "Sharmila", last_name: "Devi" }
].freeze

ActiveRecord::Base.transaction do
  # Once WorkOS sync has written a user (workos:reconcile or a webhook), sync
  # owns its email and names. Seeds only create missing users and fill users
  # that sync has not touched.
  staff = LOCAL_STAFF.to_h do |attributes|
    user = User.find_or_initialize_by(workos_id: attributes[:workos_id])
    user.update!(attributes.except(:workos_id)) unless user.workos_updated_at || user.workos_deleted?
    [ attributes[:workos_id], user ]
  end
  owner = staff.fetch(demo::USER[:workos_id])

  # The synced copy of WorkOS memberships. WorkOS stays the authority, so seeds
  # only fill a gap before the first sync. They never change a copy that sync
  # wrote (for example an inactive one), never touch removed copies kept for
  # history, and never add a copy where sync removed one or for a deleted user
  # or gym. Only the live copy counts; tombstones may exist beside it.
  seed_membership = ->(organization, workos_id, role) do
    user = staff.fetch(workos_id)
    return if user.workos_deleted? || organization.workos_deleted?

    memberships = organization.organization_memberships.where(user:)
    membership = memberships.live.first
    return if membership&.synced_from_workos?
    return if membership.nil? && memberships.where.not(workos_deleted_at: nil).exists?

    (membership || memberships.new).update!(role:, status: "active")
  end

  seed_organization = lambda do |slug:, workos_id:, name:, published:, timezone: "Asia/Kuala_Lumpur", currency: "MYR"|
    # Flowfokus owns gym settings. After sync has written the gym, sync owns its name.
    Organization.find_or_initialize_by(slug:).tap do |organization|
      organization.name = name unless organization.workos_updated_at
      organization.update!(workos_id:, published:, timezone:, currency:)
    end
  end

  seed_location = ->(organization, name, address) do
    organization.locations.find_or_initialize_by(name:).tap { |location| location.update!(address:) }
  end

  seed_member = ->(organization, name, email) do
    organization.members.find_or_create_by!(email:) { |member| member.name = name }
  end

  # Prices are immutable. Find by product and label; create once.
  seed_price = lambda do |product, label:, amount_minor:, duration_days: nil, archived: false|
    variant = product.default_variant
    price = variant.prices.find_by(label:) ||
      variant.prices.create!(organization: product.organization, product:, label:, amount_minor:,
        currency: product.organization.currency, duration_days:)
    price.archive! if archived && price.archived_at.nil?
    price
  end

  seed_product = lambda do |organization, name:, description:, published: true, position: 0, kind: "membership", benefits:|
    product = organization.products.find_or_initialize_by(name:)
    if product.new_record?
      product.kind = kind
      product.variants.build(organization:)
    end
    product.update!(description:, published:, position:)
    variant = product.default_variant
    benefits.each do |benefit|
      variant.benefits.find_or_initialize_by(name: benefit[:name]) { |record| record.assign_attributes(organization:, product:) }
        .update!(kind: benefit.fetch(:kind, "gym_access"), usage_limit: benefit[:usage_limit], location: benefit[:location],
          program_kind: benefit[:program_kind], program_ids: benefit.fetch(:program_ids, []))
    end
    product
  end

  # Programs and their coming times. Times are relative to today, so a later
  # run adds the days that are now in range and skips times that exist.
  seed_program = lambda do |organization, name:, kind:, location:, capacity:, duration_minutes:, hosts: [], description:|
    host_ids = hosts.filter_map { organization.organization_memberships.active.find_by(user: staff.fetch(_1))&.id }
    organization.programs.find_or_initialize_by(name:).tap do |program|
      program.kind = kind if program.new_record?
      program.update!(location:, capacity:, duration_minutes:, host_ids:, description:)
    end
  end

  # The next date on or after today for a weekday (0 = Sunday), in the gym's zone.
  next_weekday = ->(organization, wday) { organization.time_zone.today.then { _1 + ((wday - _1.wday) % 7) } }

  seed_ticket = lambda do |program, label:, amount_minor:|
    next if program.ticket_product&.default_variant&.prices&.exists?(label:)

    program.add_ticket!(label:, amount_minor:)
  end

  # Chainsaw: the demo organization. The demo token maps to its owner.
  chainsaw = seed_organization.(slug: demo::ORGANIZATION_SLUG, workos_id: demo::ORGANIZATION_WORKOS_ID,
    name: "Chainsaw", published: true)
  seed_membership.(chainsaw, owner.workos_id, "owner")
  seed_membership.(chainsaw, "user_rachel", "manager")
  seed_membership.(chainsaw, "user_aiman", "receptionist")
  seed_membership.(chainsaw, "user_dana", "developer")
  %w[user_aina user_farid user_ravi user_sharmila].each { seed_membership.(chainsaw, _1, "receptionist") }
  # Chainsaw has its gym site, so the site checks and smoke runs work.
  chainsaw.change_feature!("gym_site", state: "on")
  bangsar = seed_location.(chainsaw, "Bangsar", "12 Jalan Telawi, Bangsar, Kuala Lumpur")
  kiara = seed_location.(chainsaw, "Mont Kiara", "3 Jalan Kiara, Mont Kiara, Kuala Lumpur")

  unlimited = seed_product.(chainsaw, name: "Monthly Unlimited", position: 1,
    description: "Unlimited gym access and group classes at every Chainsaw location for 30 days.",
    benefits: [ { name: "Gym access", usage_limit: nil, location: nil },
                { kind: "program_access", name: "Group classes", usage_limit: nil, program_kind: "group_class" } ])
  # The 2025 rate is archived after the history below, so long-time members keep renewing at it.
  old_rate = seed_price.(unlimited, label: "Monthly (2025 rate)", amount_minor: 10_000, duration_days: 30)
  seed_price.(unlimited, label: "Monthly", amount_minor: 12_000, duration_days: 30)

  visits = seed_product.(chainsaw, name: "Monthly 8 Visits", position: 2,
    description: "Eight gym visits at any Chainsaw location within 30 days.",
    benefits: [ { name: "8 gym visits", usage_limit: 8, location: nil } ])
  seed_price.(visits, label: "Monthly", amount_minor: 8_000, duration_days: 30)

  trial = seed_product.(chainsaw, name: "Staff Trial", position: 9, published: false,
    description: "Complimentary trial issued by staff. Not shown on the gym site.",
    benefits: [ { name: "Trial visits", usage_limit: 3, location: nil } ])
  seed_price.(trial, label: "Trial", amount_minor: 0, duration_days: 7)

  student = seed_product.(chainsaw, name: "Student Monthly", position: 4,
    description: "Gym access and group classes at Bangsar for 30 days. Show a valid student card.",
    benefits: [ { name: "Gym access", usage_limit: nil, location: bangsar },
                { kind: "program_access", name: "Group classes", usage_limit: nil, program_kind: "group_class", location: bangsar } ])
  seed_price.(student, label: "Monthly", amount_minor: 8_500, duration_days: 30)

  day_pass = seed_product.(chainsaw, name: "Day Pass", kind: "pass", position: 5,
    description: "One gym visit at any Chainsaw location.",
    benefits: [ { name: "1 gym visit", usage_limit: 1, location: nil } ])
  seed_price.(day_pass, label: "Day", amount_minor: 3_000, duration_days: 1)

  pt_pack = seed_product.(chainsaw, name: "PT 5-Session Pack", kind: "pass", position: 6,
    description: "Five one-to-one personal training sessions within 90 days.",
    benefits: [ { kind: "program_access", name: "5 PT sessions", usage_limit: 5, program_kind: "appointment" } ])
  seed_price.(pt_pack, label: "5 sessions", amount_minor: 65_000, duration_days: 90)

  # Programs at Bangsar: two weekly classes, a one-day event, and appointment slots.
  yoga = seed_program.(chainsaw, name: "Yoga Flow", kind: "group_class", location: bangsar, capacity: 12,
    duration_minutes: 60, hosts: %w[user_aina], description: "A steady vinyasa class for every level. Mats provided.")
  hiit = seed_program.(chainsaw, name: "HIIT Express", kind: "group_class", location: bangsar, capacity: 16,
    duration_minutes: 45, hosts: %w[user_farid], description: "Short, hard intervals. Bring water and a towel.")
  seminar = seed_program.(chainsaw, name: "Deadlift Seminar", kind: "event", location: bangsar, capacity: 30,
    duration_minutes: 180, hosts: %w[user_ravi], description: "Technique, bracing, and programming for the deadlift.")
  coaching = seed_program.(chainsaw, name: "PT with Aina", kind: "appointment", location: bangsar, capacity: 1,
    duration_minutes: 60, hosts: %w[user_aina], description: "One-to-one personal training.")

  kettlebell = seed_program.(chainsaw, name: "Kettlebell Basics", kind: "group_class", location: bangsar, capacity: 10,
    duration_minutes: 45, hosts: %w[user_farid], description: "Swings, cleans, and presses. Learn safe technique first.")
  strength = seed_program.(chainsaw, name: "Strength Foundations", kind: "group_class", location: kiara, capacity: 14,
    duration_minutes: 60, hosts: %w[user_ravi user_farid], description: "Squat, bench, and deadlift in small groups. Coached loads.")
  mobility = seed_program.(chainsaw, name: "Mobility & Stretch", kind: "group_class", location: kiara, capacity: 15,
    duration_minutes: 45, hosts: %w[user_sharmila], description: "Slow mobility work for hips, shoulders, and spine.")

  weekly = [ [ yoga, 2, "19:00" ], [ yoga, 4, "19:00" ], [ hiit, 1, "07:00" ], [ hiit, 3, "07:00" ],
             [ hiit, 5, "07:00" ], [ kettlebell, 2, "18:00" ], [ kettlebell, 6, "09:00" ],
             [ strength, 1, "18:30" ], [ strength, 3, "18:30" ], [ strength, 5, "18:30" ], [ strength, 2, "07:00" ],
             [ mobility, 4, "12:30" ], [ mobility, 0, "10:00" ] ]
  weekly.each do |program, wday, time|
    program.schedule!(date: next_weekday.(chainsaw, wday).iso8601, time:, weeks: 4)
  end
  seminar.schedule!(date: next_weekday.(chainsaw, 6).+(7).iso8601, time: "10:00") if seminar.occurrences.upcoming.none?
  %w[09:00 10:00 11:00].each { coaching.schedule!(date: next_weekday.(chainsaw, 5).iso8601, time: _1, weeks: 2) }

  seed_ticket.(yoga, label: "Drop-in", amount_minor: 2_500)
  seed_ticket.(hiit, label: "Drop-in", amount_minor: 2_000)
  seed_ticket.(seminar, label: "Early bird", amount_minor: 8_000)
  seed_ticket.(seminar, label: "Standard", amount_minor: 12_000)
  seed_ticket.(coaching, label: "Single session", amount_minor: 15_000)
  seed_ticket.(kettlebell, label: "Drop-in", amount_minor: 2_200)
  seed_ticket.(strength, label: "Drop-in", amount_minor: 2_500)
  seed_ticket.(mobility, label: "Drop-in", amount_minor: 1_800)

  # A program needs a ticket on sale before it can be published.
  [ yoga, hiit, seminar, coaching, kettlebell, strength, mobility ].each { _1.update!(published: true) }

  class_pass = seed_product.(chainsaw, name: "10-Class Pass", kind: "pass", position: 3,
    description: "Ten group classes at Chainsaw within 60 days.",
    benefits: [ { kind: "program_access", name: "10 group classes", usage_limit: 10, program_kind: "group_class" } ])
  seed_price.(class_pass, label: "10 classes", amount_minor: 20_000, duration_days: 60)

  aisyah = seed_member.(chainsaw, "Aisyah Rahman", "aisyah@example.com")
  ben = seed_member.(chainsaw, "Ben Tan", "ben@example.com")
  chloe = seed_member.(chainsaw, "Chloe Lim", "chloe@example.com")
  # Not linked to a sign-in. Staff give Patrick a link code; he signs in on the
  # gym site as patrick@example.com and enters it.
  patrick = seed_member.(chainsaw, "Patrick Ng", "patrick@example.com")

  # Irongate: a second gym for isolation and organization switching. The demo token has no access.
  irongate = seed_organization.(slug: "irongate", workos_id: "org_irongate", name: "Irongate", published: true)
  seed_location.(irongate, "George Town", "88 Lebuh Pantai, George Town, Penang")
  seed_membership.(irongate, "user_rachel", "owner")
  iron_monthly = seed_product.(irongate, name: "Monthly Unlimited", position: 1,
    description: "Unlimited gym access for 30 days.",
    benefits: [ { name: "Gym access", usage_limit: nil, location: nil } ])
  seed_price.(iron_monthly, label: "Monthly", amount_minor: 9_900, duration_days: 30)
  iron_visits = seed_product.(irongate, name: "10 Visits", position: 2,
    description: "Ten gym visits within 60 days.",
    benefits: [ { name: "10 gym visits", usage_limit: 10, location: nil } ])
  seed_price.(iron_visits, label: "10 visits", amount_minor: 15_000, duration_days: 60)
  dinesh = seed_member.(irongate, "Dinesh Kumar", "dinesh@example.com")
  sofia = seed_member.(irongate, "Sofia Wong", "sofia@example.com")

  # History runs once, into a gym with no sales. Chloe Lim and Patrick's sign-in stay untouched for the
  # desk-sale and member-link checks.
  if chainsaw.sales.none?
    rachel = staff.fetch("user_rachel")
    weekly.each do |program, wday, time|
      program.schedule!(date: (next_weekday.(chainsaw, wday) - 84).iso8601, time:, weeks: 12)
    end
    %w[09:00 10:00 11:00].each { coaching.schedule!(date: (next_weekday.(chainsaw, 5) - 56).iso8601, time: _1, weeks: 8) }
    sick_day = hiit.occurrences.where(starts_at: ..19.days.ago).order(starts_at: :desc).first
    sick_day&.cancel!(actor: owner, reason: "Coach Farid is unwell.", at: sick_day.starts_at - 10.hours)

    history = SeedHistory.new(organization: chainsaw, sellers: [ owner, rachel ], front_desk: staff.fetch("user_aiman"))
    { aisyah => 113, ben => 125, patrick => 42, chloe => 18 }.each { |member, days| history.joined(member, days) }
    history.rebuys(chainsaw.prices.find_by!(product: class_pass))
    homes = { b: bangsar, k: kiara }
    monthly = unlimited.default_variant.prices.find_by!(label: "Monthly")
    plans = {
      unlimited: ->(member, from, home) { history.membership(member, price: monthly, location: home, from:) },
      old_rate: ->(member, from, home) { history.membership(member, price: old_rate.archived_at ? monthly : old_rate, location: home, from:) },
      student: ->(member, from, home) { history.membership(member, price: student.default_variant.prices.first, location: home, from:) },
      visits: ->(member, from, home) { history.membership(member, price: visits.default_variant.prices.first, location: home, from:) },
      pass: ->(member, from, home) { history.on(history.some_time(from)) { history.sell(member, price: class_pass.default_variant.prices.first, location: home, at: _1) } }
    }
    rates = { unlimited: 0.55, old_rate: 0.6, student: 0.65, pass: 0.6 }

    [
      [ aisyah, 112, :b, :unlimited ], [ ben, 124, :k, :old_rate ], [ patrick, 41, :k, :unlimited ],
      [ "Nurul Huda Azman", 118, :b, :unlimited ], [ "Tan Wei Jie", 122, :b, :old_rate ], [ "Ho Kah Wai", 116, :k, :old_rate ],
      [ "Priya Nair", 95, :k, :unlimited ], [ "Sarah Jenkins", 104, :k, :unlimited ], [ "Chong Yi Ling", 64, :k, :unlimited ],
      [ "Syafiqah Omar", 58, :b, :unlimited ], [ "Deepa Krishnan", 77, :k, :unlimited ], [ "Vikram Pillai", 33, :b, :unlimited ],
      [ "Faizal Hamdan", 20, :b, :unlimited ], [ "Kenneth Low", 12, :b, :unlimited ], [ "Grace Tham", 6, :b, :unlimited ],
      [ "Amanda Lee", 108, :b, :unlimited ], [ "Rizal Hashim", 92, :k, :unlimited ], [ "Natalie Foo", 73, :b, :unlimited ],
      [ "Gurpreet Singh", 67, :k, :unlimited ], [ "Chen Jia Wei", 49, :k, :unlimited ], [ "Aliya Kamal", 36, :b, :unlimited ],
      [ "Joshua Tan", 28, :k, :unlimited ], [ "Sabrina Lau", 98, :b, :old_rate ],
      [ "Arjun Menon", 100, :b, :unlimited, 2 ], [ "Lukas Becker", 120, :k, :unlimited, 3 ], [ "Lau Chee Keong", 52, :k, :unlimited, 1 ],
      [ "Farah Nadia Yusof", 80, :b, :student ], [ "Izzat Danial Roslan", 50, :b, :student ],
      [ "Teo Zhi Hao", 90, :k, :visits ], [ "Khairul Anuar", 66, :k, :visits ], [ "Suresh Subramaniam", 40, :b, :visits ],
      [ "Goh Mei Xin", 85, :b, :visits, 2 ],
      [ "Wong Kar Mun", 70, :k, :pass ], [ "Ng Pei Shan", 88, :b, :pass ], [ "Hana Sato", 45, :b, :pass ], [ "Melissa Chan", 25, :k, :pass ]
    ].each do |who, from, home, plan, periods|
      member = who.is_a?(String) ? history.member(who, from + 1) : who
      if periods
        history.membership(member, price: monthly, location: homes.fetch(home), from:, periods:)
      else
        plans.fetch(plan).(member, from, homes.fetch(home))
      end
      history.regular(member, home: homes.fetch(home), rate: rates.fetch(plan)) if rates.key?(plan)
    end

    [ [ "Kavitha Raj", 75 ], [ "Yap Jia Hui", 60 ] ].each do |name, from|
      member = history.member(name, from + 1)
      history.membership(member, price: monthly, location: bangsar, from:)
      history.on(history.some_time(from - 2)) { history.sell(member, price: pt_pack.default_variant.prices.first, location: bangsar, at: _1) }
      history.regular(member, home: bangsar, rate: 0.6)
    end

    [ [ "Zulaikha Mansor", 70 ], [ "Haziq Rosli", 55 ], [ "Aiko Tanaka", 30 ] ].each do |name, from|
      member = history.member(name, from)
      history.ticket_buyer(member)
      history.on(history.some_time(from)) { history.sell(member, price: day_pass.default_variant.prices.first, location: bangsar, at: _1) }
    end

    daniel = history.member("Daniel Fernandes", 25)
    history.on(history.at(24, 18, 40)) { history.sell(daniel, price: monthly, location: bangsar, at: _1) }
    history.on(history.at(10, 11, 5)) do |time|
      sale = daniel.sales.sole
      sale.record_refund!(actor: owner, idempotency_key: SecureRandom.uuid, payment_id: sale.payments.sole.id,
        amount_minor: sale.paid_minor, reason: "Relocated to Singapore for work.", at: time)
      sale.revoke!(actor: owner, reason: "Relocated to Singapore for work.", at: time + 1.minute)
    end

    siti = history.member("Siti Mariam Daud", 31)
    history.on(history.at(30, 9, 20)) { history.sell(siti, price: monthly, location: kiara, at: _1) }
    history.on(history.at(21, 15, 0)) do |time|
      sale = siti.sales.sole
      sale.record_refund!(actor: rachel, idempotency_key: SecureRandom.uuid, payment_id: sale.payments.sole.id,
        amount_minor: 2_000, reason: "Goodwill credit for the week the air conditioning was down.", at: time)
    end

    marcus = history.member("Marcus Yeoh", 9)
    history.on(history.at(9, 17, 30)) do |time|
      sale = history.sell(marcus, price: visits.default_variant.prices.first, location: kiara, at: time, pay: 0, fulfill: false)
      sale.void!(actor: rachel, reason: "Rang up the wrong member.", at: time + 3.minutes)
    end

    history.on(history.at(4, 12, 15)) { history.sell(history.member("Lee Jun Hao", 4), price: trial.default_variant.prices.first, location: kiara, at: _1) }
    history.on(history.at(5, 19, 10)) do |time|
      history.sell(history.member("Kumar Selvam", 5), price: monthly, location: bangsar, at: time, pay: 6_000,
        early_reason: "Pays the rest on payday, the 10th.")
    end
    history.on(history.at(1, 18, 45)) do |time|
      history.sell(history.member("Jessica Ong", 1), price: class_pass.default_variant.prices.first, location: kiara, at: time, pay: 10_000,
        method: "bank_transfer", fulfill: false)
    end
    history.on(history.at(0, 10, 20)) do |time|
      history.sell(history.member("Nadia Rahim", 0), location: bangsar, at: time, fulfill: false,
        lines: [ { price_id: visits.default_variant.prices.first.id }, { price_id: class_pass.default_variant.prices.first.id } ])
    end
    history.on(history.at(0, 11, 40)) do |time|
      history.sell(history.member("Jason Koh", 0), price: monthly, location: bangsar, at: time, pay: 0, fulfill: false)
    end
    history.member("Amirah Zainal", 2)
    history.run

    iron = SeedHistory.new(organization: irongate, sellers: [ rachel ], front_desk: rachel, seed: 2027)
    { dinesh => 97, sofia => 71 }.each { |member, days| iron.joined(member, days) }
    george_town = irongate.locations.first
    [
      [ dinesh, 96, iron_monthly ], [ sofia, 70, iron_monthly ], [ "Lim Chee Seng", 110, iron_monthly ],
      [ "Ooi Bee Lian", 84, iron_monthly ], [ "Muthu Krishnan", 60, iron_visits ], [ "Tan Siew Ling", 45, iron_monthly ],
      [ "Ahmad Faris", 38, iron_visits ], [ "Khoo Wei Ming", 15, iron_monthly ], [ "Nur Izzati", 100, iron_monthly, 2 ]
    ].each do |who, from, product, periods|
      member = who.is_a?(String) ? iron.member(who, from + 1) : who
      iron.membership(member, price: product.default_variant.prices.first, location: george_town, from:, periods:)
    end
    iron.run
  end
  old_rate.archive! if old_rate.archived_at.nil?
end

puts "Seeded: #{Organization.count} organizations, #{Location.count} locations, #{Member.count} members, " \
     "#{Product.count} products, #{Price.count} prices, #{Program.count} programs, #{Occurrence.count} times."
