// Firebase init file
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-analytics.js";

// 🔹 Твой реальный firebaseConfig
const firebaseConfig = {
  apiKey: "AIzaSyBMCSxMpBZhTruGtzT5FoyLn28k5aIbTxM",
  authDomain: "dmitriykvptk.firebaseapp.com",
  databaseURL: "https://dmitriykvptk-default-rtdb.firebaseio.com",
  projectId: "dmitriykvptk",
  storageBucket: "dmitriykvptk.firebasestorage.app",
  messagingSenderId: "793488366216",
  appId: "1:793488366216:web:75bbe17c40976c38cf5d3d",
  measurementId: "G-TFE21FTWG7"
};

// Инициализация
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const analytics = getAnalytics(app);
