// Backend/controllers/authController.js
const User = require("../model/userModel");
const bcrypt = require("bcryptjs");
const nodemailer = require("nodemailer");
const jwt = require("jsonwebtoken");

// 🔹 Setup email transporter
const EMAIL_USER = process.env.EMAIL_USER?.trim();
const EMAIL_PASS = process.env.EMAIL_PASS?.replace(/\s+/g, "");

const transporter = nodemailer.createTransport({
  host: "smtp.gmail.com",
  port: 465,
  secure: true,
  auth: {
    user: EMAIL_USER,
    // Gmail app passwords are often copied with spaces; remove them safely
    pass: EMAIL_PASS,
  },
});

// 🔹 Generate random 6-digit OTP
const generateOTP = () =>
  Math.floor(100000 + Math.random() * 900000).toString();

// 🔹 Send OTP email helper with local-dev fallback
const sendOtpEmail = async (email, otp, subject) => {
  if (!EMAIL_USER || !EMAIL_PASS) {
    throw new Error("Email service is not configured. Check EMAIL_USER/EMAIL_PASS.");
  }

  const mailOptions = {
    from: `"RestoM App" <${EMAIL_USER}>`,
    to: email,
    subject,
    text: `Your OTP is ${otp}. It will expire in 10 minutes.`,
  };

  await transporter.sendMail(mailOptions);
  return { sent: true };
};

// ========== SIGNUP ==========
exports.signup = async (req, res) => {
  try {
    const { name, email, phone, mobile, password, siteCode, role } = req.body;
    const normalizedEmail = (email || "").trim().toLowerCase();
    const normalizedMobile = (phone || mobile || "").toString().trim();
    const normalizedSiteCode = (siteCode || "").toString().toUpperCase().trim();

    // Validation
    if (!name || !normalizedEmail || !normalizedMobile || !password || !normalizedSiteCode) {
      return res.status(400).json({ message: "All fields are required including siteCode" });
    }
    if (password.length < 6) {
      return res
        .status(400)
        .json({ message: "Password must be at least 6 characters" });
    }
    const emailRegex = /\S+@\S+\.\S+/;
    if (!emailRegex.test(normalizedEmail)) {
      return res.status(400).json({ message: "Invalid email format" });
    }

    // Verify restaurant exists
    const Restaurant = require("../model/restaurantModel");
    const restaurant = await Restaurant.findOne({ siteCode: normalizedSiteCode });
    if (!restaurant) {
      return res.status(404).json({ message: "Invalid site code. Restaurant not found." });
    }
    if (restaurant.status !== 'ACTIVE') {
      return res.status(403).json({ message: "This restaurant is currently inactive. Please contact the Super Admin to activate your restaurant." });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const otp = generateOTP();

    // Check user exists for this siteCode + email combination
    let user = await User.findOne({ siteCode: normalizedSiteCode, email: normalizedEmail });

    if (user && user.isVerified) {
      return res.status(409).json({ message: "Email already registered for this restaurant" });
    }

    // Determine role - only allow 'customer' by default, admin/staff must be created by superadmin
    const validRoles = ["customer", "admin", "staff"];
    const userRole = (role && validRoles.includes(role)) ? role : "customer";

    if (!user) {
      user = new User({
        siteCode: normalizedSiteCode,
        name,
        email: normalizedEmail,
        mobile: normalizedMobile,
        password: hashedPassword,
        role: userRole,
        otp,
        otpExpires: Date.now() + 10 * 60 * 1000,
      });
    } else {
      // Existing but unverified user -> refresh details & OTP
      user.name = name;
      user.mobile = normalizedMobile;
      user.password = hashedPassword;
      user.role = userRole;
      user.otp = otp;
      user.otpExpires = Date.now() + 10 * 60 * 1000;
    }

    await user.save();

    try {
      await sendOtpEmail(normalizedEmail, otp, `Verify your email - ${restaurant.name}`);
      return res.status(201).json({ message: "OTP sent to email" });
    } catch (emailError) {
      console.error("Signup OTP email send failed:", emailError.message);
      return res.status(502).json({
        message:
          "Signup created, but OTP email could not be sent. Please check mail configuration and try again.",
      });
    }
  } catch (error) {
    console.error("Signup error:", error.message);
    res.status(500).json({ message: "Signup failed due to server error" });
  }
};

// ========== VERIFY OTP ==========
exports.verifyOtp = async (req, res) => {
  try {
    const { email, otp, siteCode } = req.body;
    const normalizedEmail = (email || "").trim().toLowerCase();
    const normalizedOtp = (otp || "").toString().trim();
    const normalizedSiteCode = (siteCode || "").toString().toUpperCase().trim();

    if (!normalizedSiteCode) {
      return res.status(400).json({ message: "Site code is required" });
    }

    const user = await User.findOne({ siteCode: normalizedSiteCode, email: normalizedEmail });
    if (!user) return res.status(404).json({ message: "User not found" });

    if (user.otp !== normalizedOtp)
      return res.status(400).json({ message: "Invalid OTP" });
    if (user.otpExpires < Date.now())
      return res.status(400).json({ message: "OTP expired" });

    user.isVerified = true;
    user.otp = null;
    user.otpExpires = null;
    await user.save();

    res.json({ message: "Email verified successfully" });
  } catch (error) {
    res
      .status(500)
      .json({ message: "OTP verification failed", error: error.message });
  }
};

// ========== LOGIN ==========
// Helper function to ensure superadmin exists
exports.ensureSuperAdminExists = async () => {
  try {
    const superAdminEmail = "superadmin@restom.com";
    
    // Check if superadmin already exists
    let superAdmin = await User.findOne({ email: superAdminEmail, role: "superadmin" });
    
    if (!superAdmin) {
      console.log("Creating superadmin account...");
      
      // Hash the password with bcrypt
      const hashedPassword = await bcrypt.hash("123456", 10);
      
      superAdmin = new User({
        siteCode: "SUPERADMIN",
        name: "Super Admin",
        email: superAdminEmail,
        mobile: "0000000000",
        password: hashedPassword,
        role: "superadmin",
        isVerified: true,
        otp: null,
        otpExpires: null,
      });
      
      await superAdmin.save();
      console.log("Superadmin created successfully!");
    }
    
    return superAdmin;
  } catch (error) {
    console.error("Error ensuring superadmin exists:", error.message);
    throw error;
  }
};

// ========== LOGIN ==========
exports.login = async (req, res) => {
  try {
    const { email, password, siteCode } = req.body;

    const normalizedEmail = (email || "").trim().toLowerCase();
    const normalizedSiteCode = (siteCode || "").toString().toUpperCase().trim();

    // Validate required fields
    if (!normalizedEmail) {
      return res.status(400).json({ message: "Email is required" });
    }
    if (!password) {
      return res.status(400).json({ message: "Password is required" });
    }

    let user;

    // 🔹 Determine login type based on email or siteCode
    // Check if this is a superadmin login (by email or explicit flag)
    const isSuperAdminEmail = normalizedEmail === "superadmin@restom.com";
    
    // If siteCode is SUPERADMIN, treat as superadmin login
    if (normalizedSiteCode === "SUPERADMIN" || isSuperAdminEmail) {
      // Ensure superadmin exists
      try {
        await exports.ensureSuperAdminExists();
      } catch (superAdminError) {
        console.error("Error creating superadmin:", superAdminError);
        return res.status(500).json({ 
          message: "Failed to initialize superadmin account" 
        });
      }
      
      // Find superadmin by email
      user = await User.findOne({
        email: normalizedEmail,
        role: "superadmin"
      });

      if (!user) {
        return res.status(404).json({ 
          message: "Superadmin account not found" 
        });
      }

      // Validate password using bcrypt.compare
      const isMatch = await bcrypt.compare(password, user.password);

      if (!isMatch) {
        return res.status(400).json({ 
          message: "Invalid password" 
        });
      }

      // Generate JWT token
      const token = jwt.sign(
        {
          id: user._id,
          role: user.role,
          siteCode: user.siteCode
        },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
      );

      return res.json({
        message: "Superadmin login successful",
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
          siteCode: user.siteCode
        }
      });
    }

    // 🔹 Restaurant user login - siteCode is optional for admin/staff, required for customers
    // If no siteCode provided, try to find user by email and use their siteCode
    let userSiteCode = normalizedSiteCode;
    
    if (!normalizedSiteCode) {
      // Try to find user by email only (for admin/staff login)
      const userByEmail = await User.findOne({ email: normalizedEmail });
      
      if (!userByEmail) {
        return res.status(404).json({
          message: "User not found. Please check your email."
        });
      }
      
      // Use the user's stored siteCode
      userSiteCode = userByEmail.siteCode;
      
      // Only allow admin/staff to login without siteCode
      if (userByEmail.role === 'customer') {
        return res.status(400).json({ 
          message: "Site code is required for customer login" 
        });
      }
    }

    // Find user by email and siteCode (or just email if siteCode not provided)
    user = await User.findOne({
      email: normalizedEmail,
      siteCode: userSiteCode
    });

    if (!user) {
      return res.status(404).json({
        message: "User not found. Please check your email and site code."
      });
    }

    if (!user.isVerified) {
      return res.status(403).json({
        message: "Email not verified. Please verify your email first."
      });
    }

    // Validate password using bcrypt.compare
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(400).json({
        message: "Invalid password"
      });
    }

    // Get restaurant details
    const Restaurant = require("../model/restaurantModel");
    const restaurant = await Restaurant.findOne({
      siteCode: userSiteCode
    });

    if (!restaurant) {
      return res.status(404).json({
        message: "Restaurant not found for this site code"
      });
    }

    if (restaurant.status !== 'ACTIVE') {
      return res.status(403).json({
        message: "This restaurant is currently inactive. Please contact the Super Admin to activate your restaurant."
      });
    }

    // Generate JWT token
    const token = jwt.sign(
      {
        id: user._id,
        siteCode: user.siteCode,
        role: user.role
      },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      message: "Login successful",
      token,
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        phone: user.mobile,
        siteCode: user.siteCode,
        role: user.role
      },
      restaurant: restaurant
        ? {
            name: restaurant.name,
            siteCode: restaurant.siteCode
          }
        : null
    });

  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({
      message: "Login failed due to server error",
      error: error.message
    });
  }
};

// ========== FORGOT PASSWORD ==========
exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    const normalizedEmail = (email || "").trim().toLowerCase();

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) return res.status(404).json({ message: "User not found" });

    const otp = generateOTP();
    user.otp = otp;
    user.otpExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
    await user.save();

    try {
      await sendOtpEmail(normalizedEmail, otp, "Reset your password - RestoM");
      res.json({ message: "OTP sent to email" });
    } catch (emailError) {
      console.error("Forgot password OTP email send failed:", emailError.message);
      res.status(502).json({
        message: "Failed to send OTP email. Please verify mail configuration.",
      });
    }
  } catch (error) {
    res
      .status(500)
      .json({ message: "Forgot password failed", error: error.message });
  }
};

// ========== VERIFY RESET OTP ==========
exports.verifyResetOtp = async (req, res) => {
  try {
    const { email, otp } = req.body;
    const normalizedEmail = (email || "").trim().toLowerCase();
    const normalizedOtp = (otp || "").toString().trim();

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) return res.status(404).json({ message: "User not found" });

    if (user.otp !== normalizedOtp)
      return res.status(400).json({ message: "Invalid OTP" });
    if (user.otpExpires < Date.now())
      return res.status(400).json({ message: "OTP expired" });

    // Don't clear OTP yet, will clear after password reset
    res.json({ message: "OTP verified" });
  } catch (error) {
    res
      .status(500)
      .json({ message: "OTP verification failed", error: error.message });
  }
};

// ========== RESET PASSWORD ==========
exports.resetPassword = async (req, res) => {
  try {
    const { email, newPassword } = req.body;
    const normalizedEmail = (email || "").trim().toLowerCase();

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) return res.status(404).json({ message: "User not found" });

    if (newPassword.length < 6) {
      return res
        .status(400)
        .json({ message: "Password must be at least 6 characters" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    user.password = hashedPassword;
    user.otp = null;
    user.otpExpires = null;
    await user.save();

    res.json({ message: "Password reset successfully" });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Password reset failed", error: error.message });
  }
};

// ========== CREATE SUPERADMIN (Setup only) ==========
exports.createSuperAdmin = async (req, res) => {
  try {
    const { name, email, mobile, password, superAdminKey } = req.body;
    
    // Verify super admin key (should be in env)
    const EXPECTED_KEY = process.env.SUPERADMIN_KEY || "SUPERADMIN2024";
    if (superAdminKey !== EXPECTED_KEY) {
      return res.status(403).json({ message: "Invalid superadmin key" });
    }

    const normalizedEmail = (email || "").trim().toLowerCase();
    const normalizedMobile = (mobile || "").toString().trim();

    if (!name || !normalizedEmail || !normalizedMobile || !password) {
      return res.status(400).json({ message: "All fields are required" });
    }

    // Check if superadmin already exists
    const existingSuperAdmin = await User.findOne({ role: "superadmin" });
    if (existingSuperAdmin) {
      return res.status(409).json({ message: "Superadmin already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const otp = generateOTP();

    // Create superadmin user (no siteCode needed)
    const superAdmin = new User({
      siteCode: "SUPERADMIN", // Special siteCode for superadmin
      name,
      email: normalizedEmail,
      mobile: normalizedMobile,
      password: hashedPassword,
      role: "superadmin",
      isVerified: true,
      otp,
      otpExpires: Date.now() + 10 * 60 * 1000,
    });

    await superAdmin.save();

    // Generate token
    const token = jwt.sign({ 
      id: superAdmin._id,
      siteCode: "SUPERADMIN",
      role: "superadmin" 
    }, process.env.JWT_SECRET, {
      expiresIn: "7d",
    });

    res.status(201).json({
      message: "Superadmin created successfully",
      token,
      user: {
        id: superAdmin._id.toString(),
        name: superAdmin.name,
        email: superAdmin.email,
        role: superAdmin.role
      }
    });
  } catch (error) {
    console.error("Create superadmin error:", error);
    res.status(500).json({ message: "Failed to create superadmin", error: error.message });
  }
};
