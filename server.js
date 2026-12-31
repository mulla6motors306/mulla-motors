const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
const UPLOAD_DIR = path.join(__dirname, "uploads");
const DB_FILE = path.join(DATA_DIR, "store.json");
fs.mkdirSync(DATA_DIR, {recursive:true});
fs.mkdirSync(UPLOAD_DIR, {recursive:true});
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify({cars:[], enquiries:[]}, null, 2));

function readStore(){ try { return JSON.parse(fs.readFileSync(DB_FILE,"utf8")); } catch { return {cars:[],enquiries:[]}; } }
function writeStore(data){ fs.writeFileSync(DB_FILE, JSON.stringify(data,null,2)); }
const adminUser = process.env.ADMIN_USER || "admin";
const adminPass = process.env.ADMIN_PASSWORD;
if (!adminPass) console.warn("WARNING: Set ADMIN_PASSWORD before public deployment.");
app.use(express.json({limit:"2mb"}));
app.use(express.urlencoded({extended:true}));
app.use(session({secret:process.env.SESSION_SECRET || "change-this-session-secret-before-deploying",resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:8*60*60*1000}}));
app.use("/uploads", express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname,"public")));
const storage = multer.diskStorage({destination:UPLOAD_DIR,filename:(req,file,cb)=>{const safe=Date.now()+"-"+Math.random().toString(36).slice(2,8)+path.extname(file.originalname).toLowerCase();cb(null,safe);}});
const upload = multer({storage,limits:{fileSize:8*1024*1024},fileFilter:(req,file,cb)=>cb(null,/^image\/(jpeg|png|webp)$/.test(file.mimetype))});
const auth=(req,res,next)=>req.session.admin?next():res.status(401).json({error:"Please log in."});

app.get("/api/cars",(req,res)=>res.json(readStore().cars.filter(c=>c.status!=="Sold")));
app.post("/api/enquiries",(req,res)=>{const s=readStore();const e={id:Date.now().toString(),type:String(req.body.type||"General").slice(0,50),name:String(req.body.name||"").slice(0,100),phone:String(req.body.phone||"").slice(0,30),message:String(req.body.message||"").slice(0,1000),createdAt:new Date().toISOString()};if(!e.phone)return res.status(400).json({error:"Phone number is required."});s.enquiries.unshift(e);writeStore(s);res.json({ok:true});});
app.post("/api/admin/login",(req,res)=>{if(!adminPass)return res.status(503).json({error:"Admin password is not configured. Set ADMIN_PASSWORD on the server."});if(req.body.username!==adminUser||!bcrypt.compareSync(String(req.body.password||""),bcrypt.hashSync(adminPass,10)))return res.status(401).json({error:"Incorrect username or password."});req.session.admin=true;res.json({ok:true});});
app.get("/api/admin/me",(req,res)=>res.json({loggedIn:!!req.session.admin}));
app.post("/api/admin/logout",auth,(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/admin/cars",auth,(req,res)=>res.json(readStore().cars));
app.post("/api/admin/cars",auth,upload.array("photos",8),(req,res)=>{const s=readStore();const c={id:Date.now().toString(),name:String(req.body.name||"").slice(0,100),brand:String(req.body.brand||"").slice(0,60),year:String(req.body.year||"").slice(0,10),km:String(req.body.km||"").slice(0,30),fuel:String(req.body.fuel||"").slice(0,30),transmission:String(req.body.transmission||"").slice(0,30),description:String(req.body.description||"").slice(0,2000),status:req.body.status==="Sold"?"Sold":"Available",photos:(req.files||[]).map(f=>"/uploads/"+f.filename),createdAt:new Date().toISOString()};if(!c.name)return res.status(400).json({error:"Car name is required."});s.cars.unshift(c);writeStore(s);res.json(c);});
app.put("/api/admin/cars/:id",auth,(req,res,next)=>{if(req.is("multipart/form-data"))return upload.array("photos",8)(req,res,next);req.files=[];next();},(req,res)=>{const s=readStore(),c=s.cars.find(x=>x.id===req.params.id);if(!c)return res.status(404).json({error:"Car not found."});for(const k of ["name","brand","year","km","fuel","transmission","description"])if(req.body[k]!==undefined)c[k]=String(req.body[k]).slice(0,k==="description"?2000:100);if(req.body.status)c.status=req.body.status==="Sold"?"Sold":"Available";if(req.files?.length)c.photos=(c.photos||[]).concat(req.files.map(f=>"/uploads/"+f.filename));writeStore(s);res.json(c);});
app.delete("/api/admin/cars/:id",auth,(req,res)=>{const s=readStore();s.cars=s.cars.filter(c=>c.id!==req.params.id);writeStore(s);res.json({ok:true});});
app.get("/api/admin/enquiries",auth,(req,res)=>res.json(readStore().enquiries));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log("Mulla Motors running on port "+PORT));
