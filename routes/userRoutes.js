import express from "express";
import {
  getUsers,
  addSalesPerson,
  deleteSalesPerson,
  updateSalesPerson,
} from "../controllers/userController.js";

const router = express.Router();

router.route("/").get(getUsers).post(addSalesPerson);

router.route("/:id").delete(deleteSalesPerson).put(updateSalesPerson);

export default router;
