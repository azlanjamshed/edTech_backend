const bcrypt = require('bcryptjs');
const { pool, query } = require('../config/db');
const { uploadPublicFile, uploadPrivatePdf } = require('../config/storage');
const { createSamplePdfBuffer, createCoverSvgBuffer } = require('../utils/pdfGenerator');
const { runMigrations } = require('./migrate');

const SAMPLE_COURSES = [
  {
    title: 'DSA Complete Handwritten Notes',
    slug: 'dsa-complete-handwritten-notes',
    category: 'HANDWRITTEN_NOTES',
    short_desc: 'Crisp, diagram-rich handwritten notes covering Arrays, Trees, Graphs, DP, and interview patterns.',
    full_desc:
      'Master Data Structures and Algorithms with 112 pages of thoughtfully structured handwritten notes designed for fast revision before coding interviews.\n\nWhat is inside:\n• Arrays, Two Pointers, Sliding Window & Prefix Sums with visual dry runs\n• Linked Lists, Stacks, Queues, Monotonic Stack patterns\n• Binary Trees, BST, Heaps & Tries with recursion tree sketches\n• Graphs: BFS, DFS, Dijkstra, Topological Sort, Union-Find\n• Dynamic Programming cheat sheets (1D, 2D, Knapsack, LCS, LIS)\n• Time & Space complexity quick-reference sheet at the back',
    price_paise: 19900,
    page_count: 112,
    cover: {
      subtitle: 'Visual patterns, dry runs & complexity sheets',
      badge: '112 Pages • PDF',
      accent: '#D97706',
      bgTop: '#FEF9EC',
      bgBottom: '#FDECC8',
    },
    pages: [
      {
        heading: 'Chapter 1: Problem Solving & Big-O Intuition',
        bullets: [
          'Always identify input constraints first: N <= 10^5 suggests O(N) or O(N log N).',
          'Recognize overlapping work before writing code: HashMaps trade O(N) space for O(1) lookup.',
          'Sketch 1 small example and 1 edge case (empty, single element, duplicates).',
        ],
        highlight: 'Correct brute force -> bottleneck identification -> optimal data structure.',
      },
      {
        heading: 'Chapter 2: Sliding Window & Two Pointers',
        bullets: [
          'Use fixed window when subarray size K is constant; track running sum or frequency map.',
          'Use variable window for longest/shortest valid subarray with non-negative values.',
          'Two pointers shine on sorted arrays, palindromes, and in-place partitioning.',
        ],
        highlight: 'Each index enters and leaves the window at most once => O(N) total time.',
      },
      {
        heading: 'Chapter 3: Dynamic Programming Framework',
        bullets: [
          'Step 1: Define state dp[i] or dp[i][j] in plain English.',
          'Step 2: Write recurrence relation covering every transition.',
          'Step 3: Initialize base cases carefully, then optimize space if only prior row is used.',
        ],
        highlight: 'Top-down memoization mirrors recursion; bottom-up tabulates in dependency order.',
      },
    ],
  },
  {
    title: 'System Design Interview Notes',
    slug: 'system-design-interview-notes',
    category: 'HANDWRITTEN_NOTES',
    short_desc: 'Architecture sketches for load balancers, caching, sharding, queues, and real-world case studies.',
    full_desc:
      'Skip dense 600-page textbooks. This 84-page handwritten notebook breaks down every building block of scalable distributed systems alongside 6 annotated interview case studies.\n\nTopics covered:\n• DNS, CDN, Reverse Proxies & Load Balancing algorithms\n• SQL vs NoSQL trade-offs, indexing, replication & sharding\n• Redis caching patterns: Cache-Aside, Write-Through, Eviction\n• Kafka / RabbitMQ event-driven architecture & idempotency\n• Case Studies: URL Shortener, WhatsApp Chat, Rate Limiter, News Feed, Ticket Booking',
    price_paise: 24900,
    page_count: 84,
    cover: {
      subtitle: 'Scalability blueprints & 6 case studies',
      badge: '84 Pages • PDF',
      accent: '#2563EB',
      bgTop: '#EFF6FF',
      bgBottom: '#DBEAFE',
    },
    pages: [
      {
        heading: '1. Four-Step System Design Framework',
        bullets: [
          'Clarify functional & non-functional requirements (latency, consistency, availability).',
          'Estimate QPS, storage growth, and read/write ratio in under 3 minutes.',
          'Draw high-level boxes first, then deep-dive into the 2 hardest bottlenecks.',
        ],
        highlight: 'Good design is about clear trade-offs, never buzzword bingo.',
      },
      {
        heading: '2. Caching & Rate Limiting Strategies',
        bullets: [
          'Cache-aside protects read-heavy endpoints; invalidate or set TTLs to bound staleness.',
          'Token Bucket handles bursts cleanly; Sliding Window Log gives strict accuracy.',
          'Prevent thundering herd with request coalescing and jittered TTL expiration.',
        ],
        highlight: 'A 95% cache hit ratio cuts database read load by 20x instantly.',
      },
      {
        heading: '3. Database Scaling Checklist',
        bullets: [
          'Start with proper B-Tree / composite indexes and query profiling.',
          'Add read replicas for read-heavy traffic before considering sharding.',
          'Shard on a high-cardinality key to avoid hot partitions.',
        ],
        highlight: 'Consistent hashing minimizes data movement when nodes join or leave.',
      },
    ],
  },
  {
    title: 'Full-Stack Web Dev Roadmap 2026',
    slug: 'full-stack-web-dev-roadmap-2026',
    category: 'ROADMAP',
    short_desc: 'Week-by-week 24-week execution roadmap from HTML/CSS fundamentals to deployed full-stack apps.',
    full_desc:
      'A practical, zero-fluff 24-week roadmap built for students and self-taught developers who want to ship real production projects and land software engineering roles.\n\nIncludes:\n• Weekly milestones, project ideas & acceptance criteria\n• React + Tailwind CSS modern frontend track\n• Node.js, Express, PostgreSQL, REST & Auth backend track\n• Git, Docker, CI/CD, Testing & Cloud Deployment checklist\n• Portfolio & GitHub README polish guide',
    price_paise: 14900,
    page_count: 48,
    cover: {
      subtitle: '24-week milestone plan with project specs',
      badge: '48 Pages • PDF',
      accent: '#059669',
      bgTop: '#ECFDF5',
      bgBottom: '#D1FAE5',
    },
    pages: [
      {
        heading: 'Phase 1 (Weeks 1-6): Modern Web Foundations',
        bullets: [
          'Master semantic HTML, Flexbox/Grid, responsive layouts, and Tailwind CSS.',
          'Deeply learn JavaScript ES6+: closures, promises, async/await, and DOM APIs.',
          'Milestone Project: Responsive personal portfolio + interactive expense tracker.',
        ],
        highlight: 'Build 1 small shipped project per week instead of watching 40-hour playlists.',
      },
      {
        heading: 'Phase 2 (Weeks 7-16): React & Backend APIs',
        bullets: [
          'Learn React hooks, routing, forms, state management, and error boundaries.',
          'Build REST APIs with Express, Zod validation, JWT auth, and PostgreSQL.',
          'Milestone Project: Full-stack e-commerce or notes platform with Admin Panel.',
        ],
        highlight: 'Learn relational modeling early — SQL pays off across your entire career.',
      },
      {
        heading: 'Phase 3 (Weeks 17-24): Production & Interviews',
        bullets: [
          'Add rate limiting, automated tests, environment validation, and logging.',
          'Deploy frontend on Vercel and backend + Postgres on Render/Railway + Neon.',
          'Write crisp case-study READMEs with architecture diagrams and live demo links.',
        ],
        highlight: 'One polished, deployed product beats five unfinished tutorial clones.',
      },
    ],
  },
  {
    title: 'Operating Systems & DBMS Quick Notes',
    slug: 'operating-systems-dbms-quick-notes',
    category: 'HANDWRITTEN_NOTES',
    short_desc: 'High-yield CS core handwritten revision pack for GATE, placements, and university exams.',
    full_desc:
      'Everything interviewers and exam papers actually ask from Operating Systems and Database Management Systems — condensed into 76 clean handwritten pages.\n\nHighlights:\n• Processes vs Threads, CPU Scheduling & Synchronization (Mutex, Semaphores)\n• Deadlocks: Banker Algorithm, Prevention & Avoidance\n• Memory Management: Paging, TLB, Page Replacement & Thrashing\n• DBMS: Normalization (1NF to BCNF), ACID, Isolation Levels & Indexing\n• Top 40 rapid-fire interview questions with crisp answers',
    price_paise: 17900,
    page_count: 76,
    cover: {
      subtitle: 'High-yield CS fundamentals for placements',
      badge: '76 Pages • PDF',
      accent: '#7C3AED',
      bgTop: '#F5F3FF',
      bgBottom: '#EDE9FE',
    },
    pages: [
      {
        heading: 'OS Core: Concurrency & Deadlocks',
        bullets: [
          'Threads share heap & code segment inside a process but keep private stacks.',
          'Four Coffman conditions for deadlock: Mutual Exclusion, Hold & Wait, No Preemption, Circular Wait.',
          'Breaking any single condition guarantees deadlock freedom.',
        ],
        highlight: 'Mutex implies ownership; a binary semaphore can be signaled by another thread.',
      },
      {
        heading: 'DBMS Core: Transactions & ACID',
        bullets: [
          'Atomicity via undo logs; Durability via Write-Ahead Logging (WAL).',
          'Isolation prevents dirty, non-repeatable, and phantom reads via MVCC/locks.',
          'Normalize to 3NF/BCNF for writes; selectively denormalize for heavy read views.',
        ],
        highlight: 'Always inspect EXPLAIN ANALYZE before adding or removing database indexes.',
      },
    ],
  },
  {
    title: 'AI / ML Engineering Roadmap',
    slug: 'ai-ml-engineering-roadmap',
    category: 'ROADMAP',
    short_desc: 'Structured path covering Python, Math intuition, Classical ML, PyTorch, RAG, and LLM deployment.',
    full_desc:
      'Go from Python developer to shipping reliable AI applications. This 56-page roadmap bridges classical machine learning foundations with practical modern LLM engineering.\n\nCovers:\n• Python, NumPy, Pandas, SQL & Probability intuition\n• Supervised/Unsupervised ML with Scikit-Learn & evaluation metrics\n• Neural Networks, Backprop & Transformers with PyTorch\n• Embeddings, Vector DBs, RAG evaluation & Agentic workflows\n• Cost optimization, latency benchmarking & production guardrails',
    price_paise: 29900,
    page_count: 56,
    cover: {
      subtitle: 'From Python & Math to PyTorch & RAG apps',
      badge: '56 Pages • PDF',
      accent: '#DC2626',
      bgTop: '#FEF2F2',
      bgBottom: '#FEE2E2',
    },
    pages: [
      {
        heading: 'Stage 1: Data & Classical ML Foundations',
        bullets: [
          'Learn vectorization in NumPy, data cleaning in Pandas, and exploratory plotting.',
          'Understand bias-variance tradeoff, regularization, and cross-validation deeply.',
          'Benchmark with simple linear/tree baselines before touching deep learning.',
        ],
        highlight: 'Clean features and honest validation splits outperform fancy models.',
      },
      {
        heading: 'Stage 2: Modern LLM & RAG Systems',
        bullets: [
          'Chunk documents cleanly with metadata; pair dense vectors with BM25 hybrid search.',
          'Measure retrieval recall separately from generation faithfulness.',
          'Add structured output schemas, retries, caching, and fallback models.',
        ],
        highlight: 'Evaluation datasets turn prompt tweaking into repeatable engineering.',
      },
    ],
  },
  {
    title: 'React & Tailwind UI Mastery Notes',
    slug: 'react-tailwind-ui-mastery-notes',
    category: 'HANDWRITTEN_NOTES',
    short_desc: 'Clean visual patterns for hooks, state architecture, accessibility, and responsive Tailwind design.',
    full_desc:
      'Level up your frontend engineering craft with 64 pages of practical handwritten guides and component blueprints.\n\nInside:\n• React rendering lifecycle, memoization & when NOT to use useMemo\n• Custom hooks architecture & clean API layers\n• Responsive Tailwind grids, spacing scales, typography & dark-mode tokens\n• Accessible dialogs, dropdowns, keyboard navigation & focus traps',
    price_paise: 12900,
    page_count: 64,
    cover: {
      subtitle: 'Hooks, state patterns & clean design systems',
      badge: '64 Pages • PDF',
      accent: '#0284C7',
      bgTop: '#F0F9FF',
      bgBottom: '#E0F2FE',
    },
    pages: [
      {
        heading: '1. Clean Component Architecture',
        bullets: [
          'Co-locate state with the lowest common ancestor that needs it.',
          'Keep API URLs and Axios interceptors centralized in src/api/.',
          'Prefer composition over mega-components loaded with 15 boolean props.',
        ],
        highlight: 'Derive values during render instead of syncing duplicate state in useEffect.',
      },
      {
        heading: '2. Tailwind Layout Discipline',
        bullets: [
          'Build mobile-first with consistent spacing steps (4, 6, 8, 12, 16).',
          'Use subtle borders, generous whitespace, and clear typographic hierarchy.',
          'Verify keyboard focus rings and WCAG AA contrast on every interactive control.',
        ],
        highlight: 'Visual restraint makes interfaces feel immediately trustworthy.',
      },
    ],
  },
];

const seed = async () => {
  await runMigrations();

  // 1. Seed initial Admin user
  const adminName = process.env.SEED_ADMIN_NAME || 'Platform Admin';
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || 'admin@notesforge.dev').toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin@123456';

  const adminHash = await bcrypt.hash(adminPassword, 12);
  const adminRes = await query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'ADMIN')
     ON CONFLICT (email) DO UPDATE SET role = 'ADMIN'
     RETURNING id, email`,
    [adminName, adminEmail, adminHash]
  );
  const adminId = adminRes.rows[0].id;
  console.log(`Admin ready: ${adminEmail} (password: ${adminPassword})`);

  // 2. Seed sample Student user
  const studentEmail = 'student@notesforge.dev';
  const studentPassword = 'Student@123456';
  const studentHash = await bcrypt.hash(studentPassword, 12);
  await query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ('Demo Student', $1, $2, 'STUDENT')
     ON CONFLICT (email) DO NOTHING`,
    [studentEmail, studentHash]
  );
  console.log(`Demo student ready: ${studentEmail} (password: ${studentPassword})`);

  // 3. Seed courses with real generated cover SVGs, preview PDFs, and private full PDFs
  for (const item of SAMPLE_COURSES) {
    const existing = await query('SELECT id FROM pdf_products WHERE slug = $1', [item.slug]);
    if (existing.rows.length > 0) {
      console.log(`Skipping existing course: ${item.slug}`);
      continue;
    }

    const coverBuffer = createCoverSvgBuffer({
      title: item.title,
      subtitle: item.cover.subtitle,
      category: item.category,
      badge: item.cover.badge,
      accent: item.cover.accent,
      bgTop: item.cover.bgTop,
      bgBottom: item.cover.bgBottom,
    });
    const thumbUpload = await uploadPublicFile({
      buffer: coverBuffer,
      originalName: `${item.slug}.svg`,
      contentType: 'image/svg+xml',
      folder: 'thumbnails',
    });

    const previewBuffer = createSamplePdfBuffer({
      title: item.title,
      subtitle: item.cover.subtitle,
      category: item.category,
      pages: item.pages.slice(0, 1),
      isPreview: true,
    });
    const previewUpload = await uploadPublicFile({
      buffer: previewBuffer,
      originalName: `${item.slug}-preview.pdf`,
      contentType: 'application/pdf',
      folder: 'previews',
    });

    const fullBuffer = createSamplePdfBuffer({
      title: item.title,
      subtitle: item.cover.subtitle,
      category: item.category,
      pages: item.pages,
      isPreview: false,
    });
    const fullUpload = await uploadPrivatePdf({
      buffer: fullBuffer,
      originalName: `${item.slug}-full.pdf`,
      contentType: 'application/pdf',
    });

    await query(
      `INSERT INTO pdf_products (
        title, slug, category, short_desc, full_desc,
        price_paise, page_count, thumbnail_url, preview_url,
        storage_key, is_published, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11)`,
      [
        item.title,
        item.slug,
        item.category,
        item.short_desc,
        item.full_desc,
        item.price_paise,
        item.page_count,
        thumbUpload.url,
        previewUpload.url,
        fullUpload.key,
        adminId,
      ]
    );
    console.log(`Seeded course: ${item.title}`);
  }

  console.log('Seed completed successfully.');
};

seed()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Seed failed:', err);
    await pool.end();
    process.exit(1);
  });
