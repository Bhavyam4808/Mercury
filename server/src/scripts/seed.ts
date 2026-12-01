import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../config/db.js";
import { env } from "../config/env.js";
import { createInitialWallet } from "../services/walletService.js";

// Curated base participants + deterministic simulated contestants for 80-player auction event
const ORIGINAL_10 = [
  { name: "Aarav Mehta", cf: "aarav_cf", lc: "aarav_lc", cc: "aarav_cc", gh: "aaravmehta", cfRating: 1942, cfMax: 2015, cfRank: "candidate master", lcRating: 2140, solved: 680 },
  { name: "Diya Sharma", cf: "diya_cp", lc: "diyasharma", cc: "diya_cc", gh: "diyasharma-dev", cfRating: 1785, cfMax: 1830, cfRank: "expert", lcRating: 1980, solved: 540 },
  { name: "Rohan Kulkarni", cf: "rohan_k", lc: "rohankul", cc: "rohan_cc", gh: "rohankul", cfRating: 2110, cfMax: 2150, cfRank: "master", lcRating: 2290, solved: 890 },
  { name: "Ananya Iyer", cf: "ananya_iyer", lc: "ananyai", cc: "ananya_cc", gh: "ananyaiyer", cfRating: 1640, cfMax: 1710, cfRank: "expert", lcRating: 1890, solved: 460 },
  { name: "Kabir Verma", cf: "kabir_v", lc: "kabirverma", cc: "kabir_cc", gh: "kabirverma", cfRating: 1520, cfMax: 1590, cfRank: "specialist", lcRating: 1760, solved: 390 },
  { name: "Sneha Nair", cf: "sneha_n", lc: "snehanair", cc: "sneha_cc", gh: "snehanair", cfRating: 1860, cfMax: 1910, cfRank: "candidate master", lcRating: 2050, solved: 610 },
  { name: "Vikramaditya Rao", cf: "vikram_rao", lc: "vikramrao", cc: "vikram_cc", gh: "vikramrao", cfRating: 1720, cfMax: 1760, cfRank: "expert", lcRating: 1920, solved: 510 },
  { name: "Meera Joshi", cf: "meera_j", lc: "meerajoshi", cc: "meera_cc", gh: "meerajoshi", cfRating: 1430, cfMax: 1495, cfRank: "specialist", lcRating: 1690, solved: 340 },
  { name: "Siddharth Bose", cf: "sid_bose", lc: "sidbose", cc: "sid_cc", gh: "sidbose", cfRating: 2025, cfMax: 2080, cfRank: "candidate master", lcRating: 2210, solved: 760 },
  { name: "Tara Deshmukh", cf: "tara_d", lc: "tarad", cc: "tara_cc", gh: "taradeshmukh", cfRating: 1690, cfMax: 1740, cfRank: "expert", lcRating: 1875, solved: 485 },
];

const FIRST_NAMES = [
  "Aditya", "Ishaan", "Neha", "Arjun", "Riya", "Varun", "Pooja", "Kunal", "Tanvi", "Dev",
  "Nikhil", "Shreya", "Karthik", "Anika", "Rishabh", "Bhavya", "Harsh", "Kavya", "Manish", "Divya",
  "Gaurav", "Sanya", "Pranav", "Isha", "Akash", "Swati", "Mayank", "Nandini", "Tushar", "Simran",
  "Aman", "Priyanka", "Sameer", "Kriti", "Rahul", "Deepika", "Mohit", "Aayushi", "Abhishek", "Pooja",
];
const LAST_NAMES = [
  "Patel", "Gupta", "Reddy", "Agarwal", "Mishra", "Bhatia", "Singh", "Chawla", "Sen", "Menon",
  "Kapoor", "Chopra", "Chakraborty", "Nambiar", "Mukherjee", "Dubey", "Pandey", "Saxena", "Malhotra", "Kashyap",
];

function generateSimulatedParticipants(): Array<{
  name: string;
  cf: string;
  lc: string;
  cc: string;
  gh: string;
  cfRating: number;
  cfMax: number;
  cfRank: string;
  lcRating: number;
  solved: number;
}> {
  const participants = [...ORIGINAL_10];
  for (let i = 10; i < 80; i++) {
    const f = FIRST_NAMES[(i - 10) % FIRST_NAMES.length];
    const l = LAST_NAMES[((i - 10) + Math.floor((i - 10) / FIRST_NAMES.length) * 3) % LAST_NAMES.length];
    const name = `${f} ${l}`;
    const cf = `sim_cf_${i + 1}`;
    const lc = `sim_lc_${i + 1}`;
    const cc = `sim_cc_${i + 1}`;
    const gh = `dev-player-${i + 1}`;
    const cfRating = 1300 + ((i * 37) % 850);
    const cfMax = cfRating + 40 + (i % 30);
    const cfRank =
      cfRating >= 2100
        ? "master"
        : cfRating >= 1900
        ? "candidate master"
        : cfRating >= 1600
        ? "expert"
        : cfRating >= 1400
        ? "specialist"
        : "pupil";
    const lcRating = cfRating + 150;
    const solved = Math.round(cfRating * 0.35 + i * 5);
    participants.push({ name, cf, lc, cc, gh, cfRating, cfMax, cfRank, lcRating, solved });
  }
  return participants;
}

const SAMPLE_PARTICIPANTS = generateSimulatedParticipants();

async function seed() {
  if (env.nodeEnv === "production") {
    console.error("Refusing to run dev seed script in production.");
    process.exit(1);
  }

  const force = process.argv.includes("--force");
  await connectDB();

  const { rows: countRows } = await query<{ count: string }>("SELECT COUNT(*)::text AS count FROM users");
  if (Number(countRows[0]?.count ?? 0) > 0 && !force) {
    console.error("Database already contains users. Pass --force to reset development data.");
    await disconnectDB();
    process.exit(1);
  }

  if (force) {
    await query("DELETE FROM auction_activity");
    await query("DELETE FROM audit_logs");
    await query("DELETE FROM wallet_transactions");
    await query("DELETE FROM bids");
    await query("DELETE FROM auctions");
    await query("DELETE FROM platform_stats");
    await query("DELETE FROM owner_wallets");
    await query("DELETE FROM participant_profiles");
    await query("DELETE FROM event_settings");
    await query("DELETE FROM users");
  }

  await query(
    `INSERT INTO event_settings (key, event_name, event_status, auction_enabled, initial_owner_kp, default_starting_bid, minimum_increment, auction_duration_seconds)
     VALUES ('singleton', 'KAIZEN Competitive Intelligence & Auction Arena', 'LIVE_AUCTION', TRUE, 25000, 500, $1, $2)`,
    [env.auctionMinBidIncrementKp, env.auctionDefaultDurationSeconds]
  );

  const adminHash = await bcrypt.hash(env.adminPassword, 10);
  const { rows: adminRows } = await query<{ id: string }>(
    `INSERT INTO users (name, email, password_hash, role, is_active)
     VALUES ($1, $2, $3, 'ADMIN', TRUE) RETURNING id`,
    [env.adminName, env.adminEmail.trim().toLowerCase(), adminHash]
  );
  const adminId = adminRows[0].id;

  const ownerHash = await bcrypt.hash("OwnerPass123!", 10);
  const ownerNames = [
    "Apex Syndicate",
    "Binary Guild",
    "Cipher Collective",
    "Delta Vanguard",
    "Euler Capital",
    "Fourier Nine",
    "Graph Theory Co.",
    "Hashira House",
    "Invariant Labs",
    "Kruskal Union",
  ];

  for (let i = 0; i < 10; i++) {
    const { rows: oRows } = await query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role, owner_number, is_active)
       VALUES ($1, $2, $3, 'OWNER', $4, TRUE) RETURNING id`,
      [ownerNames[i], `owner${i + 1}@kaizen.local`, ownerHash, i + 1]
    );
    await createInitialWallet(oRows[0].id, 25000, adminId);
  }

  const playerHash = await bcrypt.hash("PlayerPass123!", 10);
  for (let i = 0; i < SAMPLE_PARTICIPANTS.length; i++) {
    const p = SAMPLE_PARTICIPANTS[i];
    const { rows: uRows } = await query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'PARTICIPANT', TRUE) RETURNING id`,
      [p.name, `player${i + 1}@kaizen.local`, playerHash]
    );

    const { rows: pRows } = await query<{ id: string }>(
      `INSERT INTO participant_profiles (
         user_id, participant_id, display_name, bio, codeforces_handle, codechef_handle, leetcode_handle, github_username, profile_verified, auction_status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, 'AVAILABLE') RETURNING id`,
      [
        uRows[0].id,
        `KZ-${String(i + 1).padStart(3, "0")}`,
        p.name,
        "Simulated contestant for KAIZEN development auction arena. Specializes in algorithms, data structures, and contest speed.",
        p.cf,
        p.cc,
        p.lc,
        p.gh,
      ]
    );
    const profId = pRows[0].id;

    const history = Array.from({ length: 8 }, (_, idx) => ({
      date: `2026-0${idx + 1}-15`,
      rating: Math.round(p.cfRating - (7 - idx) * 35 + (idx % 2) * 20),
      contestName: `Round #${950 + idx}`,
    }));

    await query(
      `INSERT INTO platform_stats (participant_id, platform, handle, current_rating, highest_rating, rank, total_solved, contest_count, rating_history, is_mock_data, last_synced_at, sync_status)
       VALUES ($1, 'CODEFORCES', $2, $3, $4, $5, $6, $7, $8::jsonb, TRUE, NOW(), 'SYNCED')`,
      [profId, p.cf, p.cfRating, p.cfMax, p.cfRank, p.solved, 28 + i * 2, JSON.stringify(history)]
    );

    await query(
      `INSERT INTO platform_stats (participant_id, platform, handle, current_rating, highest_rating, rank, total_solved, contest_count, difficulty_stats, is_mock_data, last_synced_at, sync_status)
       VALUES ($1, 'LEETCODE', $2, $3, $4, $5, $6, $7, $8::jsonb, TRUE, NOW(), 'SYNCED')`,
      [
        profId,
        p.lc,
        p.lcRating,
        p.lcRating + 40,
        `#${1200 + i * 310}`,
        Math.round(p.solved * 0.65),
        18 + i,
        JSON.stringify({
          easy: Math.round(p.solved * 0.2),
          medium: Math.round(p.solved * 0.3),
          hard: Math.round(p.solved * 0.15),
        }),
      ]
    );

    await query(
      `INSERT INTO platform_stats (participant_id, platform, handle, extra_stats, is_mock_data, last_synced_at, sync_status)
       VALUES ($1, 'GITHUB', $2, $3::jsonb, TRUE, NOW(), 'SYNCED')`,
      [
        profId,
        p.gh,
        JSON.stringify({
          publicRepos: 14 + i * 3,
          totalStars: 22 + i * 7,
          languages: ["C++", "TypeScript", "Python"],
        }),
      ]
    );

    await query(
      `INSERT INTO platform_stats (participant_id, platform, handle, is_mock_data, sync_status, error_message)
       VALUES ($1, 'CODECHEF', $2, TRUE, 'UNAVAILABLE', 'Mock seed: CodeChef public API unavailable')`,
      [profId, p.cc]
    );

    await query(
      `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds, queue_order)
       VALUES ($1, 'SCHEDULED', 500, 0, $2, $3, $4)`,
      [profId, env.auctionMinBidIncrementKp, env.auctionDefaultDurationSeconds, i + 1]
    );
  }

  console.log("Seeded KAIZEN dev database: 1 admin, 10 owners, 80 participants, 80 queued auctions.");
  await disconnectDB();
}

seed().catch((err) => {
  console.error("Seed error:", err);
  process.exit(1);
});
