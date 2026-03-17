// Backend/Routes/orderRoutes.js
const express = require("express");
const router = express.Router();
const { siteCodeMiddleware, optionalSiteCodeMiddleware } = require("../middleware/siteCodeMiddleware");
const {
  createOrder,
  getAllOrders,
  getOrdersByUser,
  getOrdersByEmail,
  getOrderById,
  updateOrderStatus,
  getDashboardStats,
  generateBillsForCompletedOrders,
  getBillingOrders,
  markOrderAsBilled,
  debugGetAllOrders,
  debugGenerateAllBills,
} = require("../controllers/orderController");

// Apply siteCodeMiddleware to all routes
router.use(siteCodeMiddleware);

// Routes

router.post("/", createOrder);
router.get("/", getAllOrders);
router.get("/admin", getAllOrders);
router.get("/stats", getDashboardStats);

// These routes use optional middleware to allow debugging
router.get("/generate-bills", optionalSiteCodeMiddleware, generateBillsForCompletedOrders);
router.post("/generate-bills", optionalSiteCodeMiddleware, generateBillsForCompletedOrders);
router.get("/billing-orders", optionalSiteCodeMiddleware, getBillingOrders);
router.post("/mark-billed", markOrderAsBilled);

// DEBUG endpoints - no siteCode required
router.get("/debug-all", debugGetAllOrders);
router.post("/debug-generate-bills", debugGenerateAllBills);

router.get("/user/:userId", getOrdersByUser);
router.get("/email/:email", getOrdersByEmail);
router.put("/:id/status", updateOrderStatus);
router.get("/:orderId", getOrderById);

module.exports = router;
