import express from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import {
  getLeads,
  getPaginatedLeads,
  createLead,
  updateLead,
  deleteLead,
  updateStatusByWebhook,
} from "../controllers/leadController.js";

const router = express.Router();

import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = path.join(__dirname, "../uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const sanitizedName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    cb(null, Date.now() + "-" + sanitizedName);
  },
});
const upload = multer({ storage: storage });

router.route("/").get(getLeads).post(upload.single("recording"), createLead);
router.route("/paginated").get(getPaginatedLeads);

router.post("/webhook/status", updateStatusByWebhook);

router.route("/:id").put(upload.single("recording"), updateLead).delete(deleteLead);

export default router;
