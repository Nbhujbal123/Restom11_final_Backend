// Backend/controllers/orderController.js
const Order = require("../model/orderModel");
const Bill = require("../model/billModel");
const User = require("../model/userModel");

// Create a new order
exports.createOrder = async (req, res) => {
  try {
    const siteCode = req.siteCode;
    const { user, items, totalAmount, customer, tableNumber, orderType } = req.body;

    console.log("Creating order with customer data:", customer);

    // Format items with proper menuItemId
    const formattedItems = items.map((item) => ({
      menuItemId: item.id || item.menuItemId,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
    }));

    const newOrder = new Order({
      siteCode,
      user: user || null, // Allow null for guest orders
      tableNumber: tableNumber || null,
      orderType: orderType || 'delivery',
      customer: customer || { name: 'Guest', email: '', phone: '', address: '' }, // Store customer info for guest orders
      items: formattedItems,
      total: totalAmount,
    });

    await newOrder.save();
    console.log("Order saved:", newOrder);

    res
      .status(201)
      .json({ message: "Order created successfully", order: newOrder });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Error creating order", error: error.message });
  }
};

// Get orders for a user
exports.getOrdersByUser = async (req, res) => {
  try {
    const siteCode = req.siteCode;
    const { userId } = req.params;
    console.log("Fetching orders for user:", userId);
    const orders = await Order.find({ siteCode, user: userId }).sort({ createdAt: -1 });
    console.log("Orders found:", orders.length);
    res.json(orders);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Error fetching orders", error: error.message });
  }
};

// Get all orders for a customer by email
exports.getOrdersByEmail = async (req, res) => {
  try {
    const siteCode = req.siteCode;
    const { email } = req.params;
    console.log("Fetching orders for email:", email);
    
    // First find the user by email and siteCode
    const user = await User.findOne({ siteCode, email: new RegExp("^" + email + "$", "i") });
    
    let orders = [];
    if (user) {
      // If user exists, find orders by user ID
      orders = await Order.find({ siteCode, user: user._id }).sort({ createdAt: -1 });
    }
    
    // Also fetch orders that have customer.email matching (for guest orders with email)
    const guestOrders = await Order.find({
      siteCode,
      'customer.email': new RegExp("^" + email + "$", "i")
    }).sort({ createdAt: -1 });
    
    // Merge orders, avoiding duplicates
    const orderIds = new Set(orders.map(o => o._id.toString()));
    guestOrders.forEach(order => {
      if (!orderIds.has(order._id.toString())) {
        orders.push(order);
      }
    });
    
    // Sort by date
    orders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    
    console.log("Orders found:", orders.length);
    res.json(orders);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Error fetching orders", error: error.message });
  }
};

// Get all orders (for admin)
exports.getAllOrders = async (req, res) => {
  try {
    const siteCode = req.siteCode;
    const orders = await Order.find({ siteCode })
      .populate("user", "name email")
      .sort({ createdAt: -1 });
    res.json(orders);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Error fetching orders", error: error.message });
  }
};

// Get dashboard statistics
exports.getDashboardStats = async (req, res) => {
  try {
    const siteCode = req.siteCode;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    // Get all orders for this site
    const allOrders = await Order.find({ siteCode })
      .populate("user", "name email")
      .sort({ createdAt: -1 });

    // Filter today's orders
    const todayOrders = allOrders.filter(order => {
      const orderDate = new Date(order.createdAt);
      return orderDate >= today && orderDate < tomorrow;
    });

    // Calculate today's revenue
    const todayRevenue = todayOrders.reduce((sum, order) => {
      return sum + (order.total || order.items.reduce((s, i) => s + (i.price || 0) * (i.quantity || 0), 0));
    }, 0);

    // Count pending orders (all pending, not just today)
    const pendingOrders = allOrders.filter(o => o.orderStatus === 'PENDING').length;

    // Count completed orders today (support both COMPLETED and DELIVERED)
    const completedToday = todayOrders.filter(o => o.orderStatus === 'COMPLETED' || o.orderStatus === 'DELIVERED').length;

    // Total orders today
    const todayOrdersCount = todayOrders.length;

    res.json({
      todayOrders: todayOrdersCount,
      todayRevenue: todayRevenue.toFixed(2),
      pendingOrders,
      completedToday,
      recentOrders: allOrders.slice(0, 10)
    });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Error fetching statistics", error: error.message });
  }
};

// Get order by ID
exports.getOrderById = async (req, res) => {
  try {
    const siteCode = req.siteCode;
    const order = await Order.findOne({ siteCode, _id: req.params.orderId });
    if (!order) return res.status(404).json({ message: "Order not found" });
    res.json(order);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Error fetching order", error: error.message });
  }
};

// Update order status by id (for admin)
exports.updateOrderStatus = async (req, res) => {
  try {
    const { status } = req.body;
    console.log("=== UPDATE ORDER STATUS ===");
    console.log("Order ID:", req.params.id);
    console.log("New Status:", status);
    
    const updatedOrder = await Order.findByIdAndUpdate(
      req.params.id,
      { orderStatus: status },
      { new: true }
    ).populate("user", "name email");
    
    if (!updatedOrder) {
      console.log("Order not found!");
      return res.status(404).json({ message: "Order not found" });
    }
    
    console.log("Order updated. isBilled:", updatedOrder.isBilled);
    console.log("Order customer data:", updatedOrder.customer);

    // If order is completed/delivered and not already billed, create bill
    if ((status === "COMPLETED" || status === "DELIVERED") && !updatedOrder.isBilled) {
      console.log("=== PROCESSING BILLING ===");
      console.log("Order " + updatedOrder._id + " status changed to " + status + ". Processing billing.");
      
      // Get siteCode from the order
      const siteCode = updatedOrder.siteCode;
      
      // Process billing for all orders (registered users and guest orders)
      const billItems = updatedOrder.items.map((item) => ({
        productId: item.menuItemId,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
      }));

      if (updatedOrder.user) {
        // Registered user - find or create bill with customerId
        const userDoc = updatedOrder.user;
        console.log("Registered user - customerId:", userDoc._id);
        console.log("Finding UNPAID bill for customer " + userDoc._id + " (" + userDoc.name + ")");
        let bill = await Bill.findOne({
          siteCode,
          customerId: userDoc._id,
          status: "UNPAID",
        });

        if (bill) {
          console.log("Found existing UNPAID bill " + bill._id + ". Appending " + billItems.length + " items.");
          // Add siteCode if missing (for backward compatibility)
          if (!bill.siteCode) {
            bill.siteCode = siteCode;
          }
          // Append items and recalculate total
          bill.items.push(...billItems);
          const subtotal = bill.items.reduce(
            (sum, item) => sum + item.price * item.quantity,
            0
          );
          bill.subtotal = subtotal;
          bill.totalAmount = subtotal;
          // Add order to orderIds array if not already there
          if (bill.orderIds && !bill.orderIds.includes(updatedOrder._id)) {
            bill.orderIds.push(updatedOrder._id);
          }
          await bill.save();
          console.log("Bill " + bill._id + " updated. New total: " + bill.totalAmount);
        } else {
          console.log("No UNPAID bill found. Creating new bill for customer " + userDoc.name);
          // Create new bill
          const orderSubtotal = updatedOrder.total || updatedOrder.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
          const newBill = new Bill({
            siteCode,
            customerId: userDoc._id,
            customerName: userDoc.name,
            customerEmail: userDoc.email,
            orderIds: [updatedOrder._id],
            items: billItems,
            subtotal: orderSubtotal,
            totalAmount: orderSubtotal,
            status: "UNPAID",
          });
          await newBill.save();
          console.log("New bill created: " + newBill._id + " for " + newBill.totalAmount);
        }
      } else {
        // Guest order - check for existing unpaid bill by email or name
        console.log("Guest order - checking for existing bill for order " + updatedOrder._id);
        console.log("Customer info:", updatedOrder.customer);
        
        // Try to get customer info from the order (if stored)
        const customerName = updatedOrder.customer?.name || 'Guest Customer';
        const customerEmail = updatedOrder.customer?.email || '';
        const customerPhone = updatedOrder.customer?.phone || '';
        const tableNumber = updatedOrder.tableNumber || '';
        
        console.log("Looking for existing unpaid bill with:", { customerName, customerEmail, tableNumber });
        
        // Try to find existing unpaid bill - first by email
        let existingBill = null;
        
        if (customerEmail) {
          existingBill = await Bill.findOne({
            siteCode,
            customerEmail: customerEmail,
            status: "UNPAID",
          });
          console.log("Search by email result:", existingBill ? existingBill._id : 'None found');
        }
        
        // If not found by email, try by name + table
        if (!existingBill && customerName && tableNumber) {
          existingBill = await Bill.findOne({
            siteCode,
            customerName: customerName,
            tableNumber: tableNumber,
            status: "UNPAID",
          });
          console.log("Search by name+table result:", existingBill ? existingBill._id : 'None found');
        }
        
        // If still not found, try just by name
        if (!existingBill && customerName) {
          existingBill = await Bill.findOne({
            siteCode,
            customerName: customerName,
            status: "UNPAID",
          });
          console.log("Search by name result:", existingBill ? existingBill._id : 'None found');
        }
        
        if (existingBill) {
          console.log("Found existing UNPAID bill " + existingBill._id + ". Appending " + billItems.length + " items.");
          // Add siteCode if missing (for backward compatibility)
          if (!existingBill.siteCode) {
            existingBill.siteCode = siteCode;
          }
          // Append items and recalculate total
          existingBill.items.push(...billItems);
          const subtotal = existingBill.items.reduce(
            (sum, item) => sum + item.price * item.quantity,
            0
          );
          existingBill.subtotal = subtotal;
          existingBill.totalAmount = subtotal;
          // Add order to orderIds array if not already there
          if (existingBill.orderIds && !existingBill.orderIds.includes(updatedOrder._id)) {
            existingBill.orderIds.push(updatedOrder._id);
          }
          await existingBill.save();
          console.log("Bill " + existingBill._id + " updated. New total: " + existingBill.totalAmount);
        } else {
          console.log("No UNPAID bill found. Creating new bill for guest " + customerName);
          // Create new bill for guest
          const orderSubtotal = updatedOrder.total || updatedOrder.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
          const newBill = new Bill({
            siteCode,
            customerName: customerName,
            customerEmail: customerEmail,
            customerPhone: customerPhone,
            tableNumber: tableNumber,
            orderIds: [updatedOrder._id],
            items: billItems,
            subtotal: orderSubtotal,
            totalAmount: orderSubtotal,
            status: "UNPAID",
          });
          await newBill.save();
          console.log("New guest bill created: " + newBill._id + " for " + newBill.totalAmount);
        }
      }

      // Mark order as billed
      await Order.findByIdAndUpdate(updatedOrder._id, { isBilled: true });
      console.log("Order " + updatedOrder._id + " marked as isBilled: true");
    } else {
      console.log("No billing needed. Status:", status, ", isBilled:", updatedOrder.isBilled);
    }

    res.json({ message: "Order status updated", order: updatedOrder });
  } catch (error) {
    console.error("Error updating order:", error);
    res
      .status(500)
      .json({ message: "Error updating order", error: error.message });
  }
};

// Generate bills for all completed orders that are not billed
exports.generateBillsForCompletedOrders = async (req, res) => {
  try {
    const siteCode = req.siteCode;
    
    if (!siteCode) {
      return res.status(400).json({ message: "Site code is missing" });
    }
    
    console.log("=== GENERATING BILLS FOR COMPLETED ORDERS ===");
    console.log("SiteCode:", siteCode);
    
    // Find all completed orders that are not billed
    const completedOrders = await Order.find({
      siteCode,
      orderStatus: { $in: ["COMPLETED", "DELIVERED"] },
      isBilled: false
    }).populate("user", "name email");
    
    console.log(`Found ${completedOrders.length} completed orders without bills`);
    
    let billsCreated = 0;
    let billsUpdated = 0;
    
    for (const order of completedOrders) {
      console.log(`\nProcessing order: ${order._id}, Status: ${order.orderStatus}, isBilled: ${order.isBilled}`);
      
      const billItems = order.items.map((item) => ({
        productId: item.menuItemId,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
      }));

      const customerName = order.customer?.name || order.user?.name || 'Guest Customer';
      const customerEmail = order.customer?.email || order.user?.email || '';
      const customerPhone = order.customer?.phone || '';
      const tableNumber = order.tableNumber || '';
      
      if (order.user) {
        // Registered user - find or create bill with customerId
        const userDoc = order.user;
        let bill = await Bill.findOne({
          siteCode,
          customerId: userDoc._id,
          status: "UNPAID",
        });

        if (bill) {
          console.log("Found existing UNPAID bill. Appending items.");
          // Add siteCode if missing (for backward compatibility)
          if (!bill.siteCode) {
            bill.siteCode = siteCode;
          }
          bill.items.push(...billItems);
          const subtotal = bill.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
          bill.subtotal = subtotal;
          bill.totalAmount = subtotal;
          if (bill.orderIds && !bill.orderIds.includes(order._id)) {
            bill.orderIds.push(order._id);
          }
          await bill.save();
          billsUpdated++;
        } else {
          console.log("Creating new bill for customer");
          const orderSubtotal = order.total || order.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
          const newBill = new Bill({
            siteCode,
            customerId: userDoc._id,
            customerName: userDoc.name,
            customerEmail: userDoc.email,
            orderIds: [order._id],
            items: billItems,
            subtotal: orderSubtotal,
            totalAmount: orderSubtotal,
            status: "UNPAID",
          });
          await newBill.save();
          billsCreated++;
        }
      } else {
        // Guest order
        let existingBill = null;
        
        if (customerEmail) {
          existingBill = await Bill.findOne({
            siteCode,
            customerEmail: customerEmail,
            status: "UNPAID",
          });
        }
        
        if (!existingBill && customerName && tableNumber) {
          existingBill = await Bill.findOne({
            siteCode,
            customerName: customerName,
            tableNumber: tableNumber,
            status: "UNPAID",
          });
        }
        
        if (!existingBill && customerName) {
          existingBill = await Bill.findOne({
            siteCode,
            customerName: customerName,
            status: "UNPAID",
          });
        }
        
        if (existingBill) {
          console.log("Found existing UNPAID bill for guest. Appending items.");
          // Add siteCode if missing (for backward compatibility)
          if (!existingBill.siteCode) {
            existingBill.siteCode = siteCode;
          }
          existingBill.items.push(...billItems);
          const subtotal = existingBill.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
          existingBill.subtotal = subtotal;
          existingBill.totalAmount = subtotal;
          if (existingBill.orderIds && !existingBill.orderIds.includes(order._id)) {
            existingBill.orderIds.push(order._id);
          }
          await existingBill.save();
          billsUpdated++;
        } else {
          console.log("Creating new bill for guest");
          const orderSubtotal = order.total || order.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
          const newBill = new Bill({
            siteCode,
            customerName: customerName,
            customerEmail: customerEmail,
            customerPhone: customerPhone,
            tableNumber: tableNumber,
            orderIds: [order._id],
            items: billItems,
            subtotal: orderSubtotal,
            totalAmount: orderSubtotal,
            status: "UNPAID",
          });
          await newBill.save();
          billsCreated++;
        }
      }
      
      // Mark order as billed
      await Order.findByIdAndUpdate(order._id, { isBilled: true });
    }
    
    console.log(`\n=== SUMMARY ===`);
    console.log(`Bills created: ${billsCreated}`);
    console.log(`Bills updated: ${billsUpdated}`);
    console.log(`Total processed: ${completedOrders.length}`);
    
    res.json({
      message: "Bills generated successfully",
      billsCreated,
      billsUpdated,
      totalProcessed: completedOrders.length
    });
  } catch (error) {
    console.error("Error generating bills:", error);
    res
      .status(500)
      .json({ message: "Error generating bills", error: error.message });
  }
};

// Get billing orders - orders that are completed but not yet billed
exports.getBillingOrders = async (req, res) => {
  try {
    const siteCode = req.siteCode;
    
    if (!siteCode) {
      return res.status(400).json({ message: "Site code is required" });
    }
    
    // Get orders where orderStatus = COMPLETED and isBilled = false
    const billingOrders = await Order.find({
      siteCode,
      orderStatus: "COMPLETED",
      isBilled: false
    })
    .populate("user", "name email")
    .sort({ createdAt: -1 });
    
    console.log(`Found ${billingOrders.length} billing orders (completed, not billed)`);
    
    res.json({
      orders: billingOrders,
      count: billingOrders.length
    });
  } catch (error) {
    console.error("Error fetching billing orders:", error);
    res.status(500).json({ message: "Error fetching billing orders", error: error.message });
  }
};

// Mark order as billed
exports.markOrderAsBilled = async (req, res) => {
  try {
    const { orderIds } = req.body;
    const siteCode = req.siteCode;
    
    if (!siteCode) {
      return res.status(400).json({ message: "Site code is required" });
    }
    
    if (!orderIds || !Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({ message: "Order IDs are required" });
    }
    
    console.log("Marking orders as billed:", orderIds);
    
    // Update all specified orders to isBilled = true
    const result = await Order.updateMany(
      {
        _id: { $in: orderIds },
        siteCode,
        orderStatus: "COMPLETED"
      },
      { isBilled: true }
    );
    
    console.log(`Marked ${result.modifiedCount} orders as billed`);
    
    res.json({
      message: "Orders marked as billed",
      count: result.modifiedCount
    });
  } catch (error) {
    console.error("Error marking orders as billed:", error);
    res.status(500).json({ message: "Error marking orders as billed", error: error.message });
  }
};

// DEBUG: Get all orders regardless of siteCode (for debugging)
exports.debugGetAllOrders = async (req, res) => {
  try {
    const orders = await Order.find({})
      .populate("user", "name email")
      .sort({ createdAt: -1 })
      .limit(50);
    
    // Group by status
    const statusCounts = {};
    orders.forEach(o => {
      statusCounts[o.orderStatus] = (statusCounts[o.orderStatus] || 0) + 1;
    });
    
    res.json({
      total: orders.length,
      statusCounts,
      orders: orders.map(o => ({
        _id: o._id,
        siteCode: o.siteCode,
        orderStatus: o.orderStatus,
        isBilled: o.isBilled,
        total: o.total,
        customer: o.customer,
        createdAt: o.createdAt
      }))
    });
  } catch (error) {
    res.status(500).json({ message: "Error fetching orders", error: error.message });
  }
};

// DEBUG: Generate bills for ALL completed orders in database (ignoring siteCode)
exports.debugGenerateAllBills = async (req, res) => {
  try {
    console.log("=== DEBUG: Generating bills for ALL completed orders ===");
    
    // Find ALL completed orders regardless of siteCode
    const completedOrders = await Order.find({
      orderStatus: { $in: ["COMPLETED", "DELIVERED"] }
    })
    .populate("user", "name email")
    .sort({ createdAt: -1 });
    
    console.log(`Found ${completedOrders.length} completed/delivered orders in database`);
    
    let billsCreated = 0;
    let billsUpdated = 0;
    let alreadyBilled = 0;
    
    for (const order of completedOrders) {
      console.log(`\nProcessing order: ${order._id}, Status: ${order.orderStatus}, isBilled: ${order.isBilled}, siteCode: ${order.siteCode}`);
      
      if (order.isBilled) {
        alreadyBilled++;
        continue;
      }
      
      const billItems = order.items.map((item) => ({
        productId: item.menuItemId,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
      }));

      const customerName = order.customer?.name || order.user?.name || 'Guest Customer';
      const customerEmail = order.customer?.email || order.user?.email || '';
      const customerPhone = order.customer?.phone || '';
      const tableNumber = order.tableNumber || '';
      const siteCode = order.siteCode || 'UNKNOWN';
      
      // Try to find existing unpaid bill
      let existingBill = null;
      if (customerEmail) {
        existingBill = await Bill.findOne({
          customerEmail,
          status: "UNPAID",
          siteCode
        });
      }
      
      if (!existingBill && customerName && tableNumber) {
        existingBill = await Bill.findOne({
          customerName,
          tableNumber,
          status: "UNPAID",
          siteCode
        });
      }
      
      if (existingBill) {
        existingBill.items.push(...billItems);
        const subtotal = existingBill.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
        existingBill.subtotal = subtotal;
        existingBill.totalAmount = subtotal;
        if (existingBill.orderIds && !existingBill.orderIds.includes(order._id)) {
          existingBill.orderIds.push(order._id);
        }
        await existingBill.save();
        billsUpdated++;
        console.log(`Updated existing bill ${existingBill._id}`);
      } else {
        const orderSubtotal = order.total || order.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
        const newBill = new Bill({
          siteCode,
          customerName,
          customerEmail,
          customerPhone,
          tableNumber,
          orderIds: [order._id],
          items: billItems,
          subtotal: orderSubtotal,
          totalAmount: orderSubtotal,
          status: "UNPAID",
        });
        await newBill.save();
        billsCreated++;
        console.log(`Created new bill ${newBill._id} for order ${order._id}`);
      }
      
      // Mark order as billed
      await Order.findByIdAndUpdate(order._id, { isBilled: true });
    }
    
    res.json({
      message: "Debug bills generated",
      completedOrdersFound: completedOrders.length,
      billsCreated,
      billsUpdated,
      alreadyBilled
    });
  } catch (error) {
    console.error("Error generating debug bills:", error);
    res.status(500).json({ message: "Error generating bills", error: error.message });
  }
};
