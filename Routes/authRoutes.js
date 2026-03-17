// Backend/Routes/authRoutes.js
const express = require("express");
const router = express.Router();
const {
  signup,
  verifyOtp,
  login,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  createSuperAdmin,
  ensureSuperAdminExists,
} = require("../controllers/authController");

// Public routes - no siteCode required
router.post("/signup", signup);
router.post("/verify-otp", verifyOtp);
router.post("/login", login);
router.post("/forgot-password", forgotPassword);
router.post("/verify-reset-otp", verifyResetOtp);
router.post("/reset-password", resetPassword);
router.post("/create-superadmin", createSuperAdmin);

// Helper route to ensure superadmin exists (can be called once on setup)
router.get("/ensure-superadmin", ensureSuperAdminExists);

module.exports = router;
