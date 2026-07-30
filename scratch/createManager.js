import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import User from "../models/User.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load env vars
dotenv.config({ path: path.join(__dirname, "../.env") });

const run = async () => {
  try {
    const dbUri = process.env.NODE_ENV === "production" ? process.env.MONGODB_URI : process.env.MONGODB_URI_BETA;
    if (!dbUri) {
      throw new Error("MONGODB_URI or MONGODB_URI_BETA is not defined in the environment variables.");
    }
    
    console.log("Connecting to Database...");
    await mongoose.connect(dbUri);
    console.log("Connected successfully!");

    const email = "info@petsfolio.com";
    const password = "123456";
    const name = "Sales Manager";
    const role = "sales manager";

    let user = await User.findOne({ email });

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    if (user) {
      console.log("User already exists. Updating password and role...");
      user.password = hashedPassword;
      user.role = role;
      user.name = name;
      await user.save();
      console.log("User updated successfully!");
    } else {
      console.log("Creating new Sales Manager user...");
      user = await User.create({
        name,
        email,
        password: hashedPassword,
        role,
      });
      console.log("User created successfully!");
    }

    console.log("Closing connection...");
    await mongoose.connection.close();
    process.exit(0);
  } catch (error) {
    console.error("Error creating/updating user:", error);
    process.exit(1);
  }
};

run();
