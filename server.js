const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
console.log("Supabase URL present:", !!process.env.SUPABASE_URL);
console.log("Supabase key present:", !!process.env.SUPABASE_SECRET_KEY);

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
  throw new Error("Supabase environment variables are missing.");
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const BUCKET = "car-photos";
const adminUser = process.env.ADMIN_USER || "admin";
const adminPass = process.env.ADMIN_PASSWORD;

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000
  }
}));

app.use(express.static(path.join(__dirname, "public")));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) =>
    cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype))
});

const auth = (req, res, next) =>
  req.session.admin ? next() : res.status(401).json({ error: "Please log in." });

async function uploadPhotos(files) {
  const urls = [];

  for (const file of files || []) {
    const ext = path.extname(file.originalname).toLowerCase();
    const fileName = crypto.randomUUID() + ext;

    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(fileName, file.buffer, {
        contentType: file.mimetype,
        upsert: false
      });

    if (error) throw error;

    const { data } = supabase.storage
      .from(BUCKET)
      .getPublicUrl(fileName);

    urls.push(data.publicUrl);
  }

  return urls;
}

function carData(row) {
  return {
    ...row,
    createdAt: row.created_at
  };
}

app.get("/api/cars", async (req, res) => {
  const { data, error } = await supabase
    .from("cars")
    .select("*")
    .neq("status", "Sold")
    .order("created_at", { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data.map(carData));
});

app.post("/api/enquiries", async (req, res) => {
  const e = {
    type: String(req.body.type || "General").slice(0, 50),
    name: String(req.body.name || "").slice(0, 100),
    phone: String(req.body.phone || "").slice(0, 30),
    message: String(req.body.message || "").slice(0, 1000)
  };

  if (!e.phone) {
    return res.status(400).json({ error: "Phone number is required." });
  }

  const { error } = await supabase.from("enquiries").insert(e);
  if (error) return res.status(500).json({ error: error.message });

  res.json({ ok: true });
});

app.post("/api/admin/login", (req, res) => {
  if (!adminPass) {
    return res.status(503).json({ error: "Admin password is not configured." });
  }

  const entered = String(req.body.password || "");
  const correct = bcrypt.compareSync(
    entered,
    bcrypt.hashSync(adminPass, 10)
  );

  if (req.body.username !== adminUser || !correct) {
    return res.status(401).json({ error: "Incorrect username or password." });
  }

  req.session.admin = true;
  res.json({ ok: true });
});

app.get("/api/admin/me", (req, res) =>
  res.json({ loggedIn: !!req.session.admin })
);

app.post("/api/admin/logout", auth, (req, res) =>
  req.session.destroy(() => res.json({ ok: true }))
);

app.get("/api/admin/cars", auth, async (req, res) => {
  const { data, error } = await supabase
    .from("cars")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data.map(carData));
});

app.post("/api/admin/cars", auth, upload.array("photos", 8), async (req, res) => {
  try {
    const name = String(req.body.name || "").slice(0, 100);
    if (!name) return res.status(400).json({ error: "Car name is required." });

    const photos = await uploadPhotos(req.files);

    const car = {
      name,
      price: req.body.price ? 
      Number(req.body.price) : null,
      brand: String(req.body.brand || "").slice(0, 60),
      year: req.body.year ? parseInt(req.body.year, 10) || null : null,
      km: String(req.body.km || "").slice(0, 30),
      fuel: String(req.body.fuel || "").slice(0, 30),
      transmission: String(req.body.transmission || "").slice(0, 30),
      description: String(req.body.description || "").slice(0, 2000),
      status: req.body.status === "Sold" ? "Sold" : "Available",
      photos
    };

    const { data, error } = await supabase
      .from("cars")
      .insert(car)
      .select()
      .single();

    if (error) throw error;
    res.json(carData(data));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.put("/api/admin/cars/:id", auth, upload.array("photos", 8), async (req, res) => {
  try {
    const { data: existing, error: findError } = await supabase
      .from("cars")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();

    if (findError) throw findError;
    if (!existing) return res.status(404).json({ error: "Car not found." });

    const updates = {};

for (const key of ["name", "brand", "km", "fuel", "transmission", "description"]) {
  if (req.body[key] !== undefined) {
    updates[key] = String(req.body[key]).slice(0, key === "description" ? 2000 : 100);
  }
}

if (req.body.price !== undefined) {
  updates.price = req.body.price ? Number(req.body.price) : null;
}

    if (req.body.year !== undefined) {
      updates.year = req.body.year ? parseInt(req.body.year, 10) || null : null;
    }

    if (req.body.status !== undefined) {
      updates.status = req.body.status === "Sold" ? "Sold" : "Available";
    }

    if (req.files?.length) {
      updates.photos = [
        ...(existing.photos || []),
        ...(await uploadPhotos(req.files))
      ];
    }

    const { data, error } = await supabase
      .from("cars")
      .update(updates)
      .eq("id", req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json(carData(data));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/admin/cars/:id", auth, async (req, res) => {
  const { error } = await supabase
    .from("cars")
    .delete()
    .eq("id", req.params.id);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

app.get("/api/admin/enquiries", auth, async (req, res) => {
  const { data, error } = await supabase
    .from("enquiries")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.get("*", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "index.html"))
);

app.listen(PORT, () => console.log("Mulla Motors running on port " + PORT));
