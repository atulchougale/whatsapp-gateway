const express = require("express");

const rootRoute = require("./routes/rootRoute");
const sessionRoute = require("./routes/sessionRoute");
const sendRoute = require("./routes/sendRoute");
const logoutRoute = require("./routes/logoutRoute");
const healthRoute = require("./routes/healthRoute");

const app = express();

// Behind Render's (or any) HTTPS proxy: lets req.secure reflect the real
// protocol, so the client cookie is marked Secure.
app.set("trust proxy", 1);

 /*                                                                         
 -------------------------------------------------------------------------- 
 Global Middleware                                                          
 -------------------------------------------------------------------------- 
 Parses incoming JSON request bodies.                                       
 -------------------------------------------------------------------------- 
 */                                                                         

app.use(express.json());

 /*                                                                         
 -------------------------------------------------------------------------- 
 Public Routes                                                              
 -------------------------------------------------------------------------- 
 Browser entry points.                                                      
 -------------------------------------------------------------------------- 
 */                                                                         

app.use("/", rootRoute);
app.use("/", sessionRoute);

 /*                                                                         
 -------------------------------------------------------------------------- 
 API Routes                                                                 
 -------------------------------------------------------------------------- 
 Gateway APIs.                                                              
 -------------------------------------------------------------------------- 
 */                                                                         

app.use("/api", sendRoute);
app.use("/api", logoutRoute);
app.use("/api", healthRoute);

 /*                                                                         
 -------------------------------------------------------------------------- 
 404 Route Handler                                                          
 -------------------------------------------------------------------------- 
 Handles all unknown routes.                                                
 -------------------------------------------------------------------------- 
 */                                                                         

app.use((req, res) => {


return res.status(404).json({

    success: false,

    message: "Route not found."

});


});

module.exports = app;
