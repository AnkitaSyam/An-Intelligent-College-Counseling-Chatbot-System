import React, { useState, useRef, useEffect } from 'react';
import { Send, UserRound, ArrowLeft, Calendar, CheckCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { db, auth } from '../firebaseConfig';
import {
    collection, addDoc, query, orderBy, updateDoc,
    onSnapshot, serverTimestamp, doc, setDoc, getDoc
} from 'firebase/firestore';
import { analyzeMood } from '../utils/moodAnalyzer';

const formatTimestamp = (ts) => {
    if (!ts) return new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    if (ts.toDate) return ts.toDate().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    if (typeof ts === 'string' || typeof ts === 'number') return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const initializingChats = new Set();

const ChatCounselor = () => {
    const [messages, setMessages] = useState([]);
    const [input, setInput] = useState('');
    const [loading, setLoading] = useState(true);
    const [chatMetadata, setChatMetadata] = useState(null);
    const [slots, setSlots] = useState([]);
    const [slotTimeStatus, setSlotTimeStatus] = useState('none');
    const messagesEndRef = useRef(null);

    const userStr = localStorage.getItem('counseling_currentUser');
    const user = userStr ? JSON.parse(userStr) : null;
    const chatId = user?.uid || 'unknown';

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    useEffect(() => {
        if (!user) return;

        const ensureChatRoom = async () => {
            if (initializingChats.has(chatId)) return;
            initializingChats.add(chatId);

            const chatRef = doc(db, 'counselorChats', chatId);
            const snap = await getDoc(chatRef);
            if (!snap.exists()) {
                await setDoc(chatRef, {
                    studentId: user.uid,
                    studentEmail: user.email,
                    createdAt: serverTimestamp()
                });
                await addDoc(collection(db, 'counselorChats', chatId, 'messages'), {
                    text: "Hello! I'm your assigned counselor. How can I support you today?",
                    sender: 'counselor',
                    createdAt: serverTimestamp()
                });
            }
        };

        ensureChatRoom();

        const q = query(
            collection(db, 'counselorChats', chatId, 'messages'),
            orderBy('createdAt', 'asc')
        );
        const unsub = onSnapshot(q, (snapshot) => {
            const msgs = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

            msgs.forEach(msg => {
                if ((msg.sender === 'counselor' || msg.sender === 'system') && !msg.read) {
                    updateDoc(doc(db, 'counselorChats', chatId, 'messages', msg.id), { read: true }).catch(() => {});
                }
            });

            msgs.sort((a, b) => {
                const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.now() + 100000;
                const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now() + 100000;
                return tA - tB;
            });
            setMessages(msgs);
            setLoading(false);
        });

        const chatUnsub = onSnapshot(doc(db, 'counselorChats', chatId), (docSnap) => {
            if (docSnap.exists()) {
                const data = docSnap.data();
                console.log("chatMetadata updated:", data);
                setChatMetadata(data);
            }
        });

        const slotsUnsub = onSnapshot(collection(db, 'counselorSlots'), (snapshot) => {
            setSlots(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
        });

        return () => { unsub(); chatUnsub(); slotsUnsub(); };
    }, [chatId]);

    const slotStatus = chatMetadata?.slotStatus;

    let isSlotApproved = false;
    let approvedSlotDetails = null;

    if (slotStatus === 'approved' && chatMetadata?.approvedSlot) {
        isSlotApproved = true;
        approvedSlotDetails = chatMetadata.approvedSlot;
    } else if (slotStatus !== 'requested') {
        // Only fallback to searching raw slots if we don't have an active pending request.
        // Otherwise, we might accidentally lock onto an old, expired slot from earlier today.
        const recentConfirmed = slots
            .filter(s => s.bookedByUid === chatId && s.status === 'confirmed')
            .sort((a, b) => new Date(`${b.date}T${b.startTime}`) - new Date(`${a.date}T${a.startTime}`));
            
        if (recentConfirmed.length > 0) {
            isSlotApproved = true;
            approvedSlotDetails = {
                date: recentConfirmed[0].date,
                time: recentConfirmed[0].startTime || recentConfirmed[0].time,
                slotId: recentConfirmed[0].id
            };
        }
    }

    const endSlotDateMillis = React.useMemo(() => {
        if (!approvedSlotDetails) return null;
        try {
            const slotDate = new Date(`${approvedSlotDetails.date}T${approvedSlotDetails.time}`);
            let endSlotDate = new Date(slotDate.getTime() + 60 * 60 * 1000);
            if (approvedSlotDetails.endTime) {
                endSlotDate = new Date(`${approvedSlotDetails.date}T${approvedSlotDetails.endTime}`);
            } else if (approvedSlotDetails.slotId) {
                const matchedSlot = slots.find(s => s.id === approvedSlotDetails.slotId);
                if (matchedSlot && matchedSlot.endTime) {
                    endSlotDate = new Date(`${approvedSlotDetails.date}T${matchedSlot.endTime}`);
                }
            }
            return endSlotDate.getTime();
        } catch (e) {
            return null;
        }
    }, [approvedSlotDetails, slots]);

    useEffect(() => {
        const checkStatus = () => {
            if (!approvedSlotDetails) return 'none';
            try {
                const nowMillis = Date.now();
                const slotDate = new Date(`${approvedSlotDetails.date}T${approvedSlotDetails.time}`).getTime();

                if (nowMillis < slotDate) return 'upcoming';
                if (endSlotDateMillis && nowMillis > endSlotDateMillis) return 'expired';
                return 'active';
            } catch (e) {
                return 'none';
            }
        };

        const interval = setInterval(() => {
            setSlotTimeStatus(checkStatus());
        }, 10000);
        setSlotTimeStatus(checkStatus());
        return () => clearInterval(interval);
    }, [approvedSlotDetails, endSlotDateMillis]);

    const [counselorTimeout, setCounselorTimeout] = useState(false);
    useEffect(() => {
        const checkTimeout = () => {
            // Only enforce the 5-minute counselor inactivity timeout if the slot is officially EXPIRED.
            if (slotTimeStatus === 'expired' && chatMetadata?.chatOpenedByCounselor && chatMetadata?.lastSenderRole === 'student' && chatMetadata?.lastMessageAt) {
                const msgMillis = chatMetadata.lastMessageAt.toMillis ? chatMetadata.lastMessageAt.toMillis() : Date.now();
                if (Date.now() - msgMillis > 5 * 60 * 1000) {
                    setCounselorTimeout(true);
                    updateDoc(doc(db, 'counselorChats', chatId), { chatOpenedByCounselor: false }).catch(() => {});
                } else {
                    setCounselorTimeout(false);
                }
            } else {
                setCounselorTimeout(false);
            }
        };
        const interval = setInterval(checkTimeout, 5000);
        checkTimeout();
        return () => clearInterval(interval);
    }, [chatMetadata, chatId, slotTimeStatus]);

    const chatOpenedByCounselor = chatMetadata?.chatOpenedByCounselor === true && !counselorTimeout;
    const canChat = isSlotApproved && slotTimeStatus === 'active';
    const hasSentFreeMessage = messages.some(m => m.sender === 'student');
    const isInputEnabled = true;

    const handleSend = async (e) => {
        e.preventDefault();
        if (!input.trim() || !user) return;

        const text = input.trim();
        setInput('');

        await addDoc(collection(db, 'counselorChats', chatId, 'messages'), {
            text,
            sender: 'student',
            senderEmail: user.email,
            createdAt: serverTimestamp()
        });

        const mood = analyzeMood(text);
        await addDoc(collection(db, 'studentMoodLogs'), {
            studentId: user.uid,
            source: 'counselor_chat',
            text: text.length > 50 ? text.substring(0, 50) + '...' : text,
            score: mood.score,
            emotion: mood.emotion,
            dateStr: new Date().toLocaleDateString('en-US'),
            timestamp: serverTimestamp()
        });

        await updateDoc(doc(db, 'counselorChats', chatId), {
            lastSenderRole: 'student',
            lastMessage: text,
            lastMessageAt: serverTimestamp(),
            hasUnreadMessagesFromStudent: true
        }).catch(() => { });

        await addDoc(collection(db, 'counselorNotifications'), {
            text: `New message from student (${user.email})`,
            type: 'message',
            chatId,
            studentEmail: user.email,
            read: false,
            createdAt: serverTimestamp()
        });
    };

    return (
        <div className="min-h-screen bg-background flex flex-col">
            <header className="bg-card border-b border-gray-100 p-4 sticky top-0 z-10 flex items-center justify-between shadow-sm">
                <div className="flex items-center space-x-4">
                    <Link to="/dashboard" className="p-2 hover:bg-gray-100 rounded-full transition-colors">
                        <ArrowLeft size={20} className="text-gray-600" />
                    </Link>
                    <div className="flex items-center space-x-3">
                        <div className="bg-primary/20 text-primary p-2 rounded-full">
                            <UserRound size={24} />
                        </div>
                        <div>
                            <h1 className="font-bold text-gray-800">College Counselor</h1>
                            {isSlotApproved && approvedSlotDetails && (
                                <p className="text-xs text-green-500">
                                    Slot approved: {approvedSlotDetails.date} at {approvedSlotDetails.time}
                                </p>
                            )}
                        </div>
                    </div>
                </div>
                <Link
                    to="/slot-management"
                    className="flex items-center space-x-2 bg-primary/10 text-primary px-4 py-2 rounded-full hover:bg-primary hover:text-white transition-colors"
                >
                    <Calendar size={18} />
                    <span className="font-medium text-sm">Book Appointment</span>
                </Link>
            </header>

            {slotStatus === 'requested' && (
                <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-sm text-amber-800 text-center">
                    Slot requested — waiting for counselor approval.
                </div>
            )}
            {isSlotApproved && approvedSlotDetails && slotTimeStatus === 'upcoming' && (
                <div className="bg-blue-50 border-b border-blue-200 px-4 py-2 text-sm text-blue-800 text-center">
                    Slot approved for {approvedSlotDetails.date} at {approvedSlotDetails.time}. Chat will unlock when your slot begins.
                </div>
            )}
            {isSlotApproved && approvedSlotDetails && slotTimeStatus === 'expired' && (
                <div className="bg-red-50 border-b border-red-200 px-4 py-2 text-sm text-red-800 text-center">
                    Your slot from {approvedSlotDetails.date} at {approvedSlotDetails.time} has ended. Please request a new slot.
                </div>
            )}
            {isSlotApproved && approvedSlotDetails && slotTimeStatus === 'active' && (
                <div className="bg-green-50 border-b border-green-200 px-4 py-2 text-sm text-green-800 text-center">
                    ✓ Slot is active ({approvedSlotDetails.time}). You can now chat freely.
                </div>
            )}

            <main className="flex-1 p-4 overflow-y-auto max-w-4xl w-full mx-auto" style={{ height: 'calc(100vh - 140px)' }}>
                {loading ? (
                    <div className="flex justify-center items-center h-full text-gray-400">Loading messages...</div>
                ) : (
                    <div className="space-y-6">
                        {messages.map((message) => (
                            <div key={message.id} className={`flex flex-col ${message.sender === 'system'
                                ? 'items-center'
                                : message.sender === 'student'
                                    ? 'items-end'
                                    : 'items-start'
                                }`}>
                                {message.sender !== 'system' && (
                                    <span className="text-xs text-gray-400 mb-1 ml-1 mr-1">
                                        {message.sender === 'student' ? 'You' : message.sender === 'tutor' ? `Tutor (${message.senderName || 'Tutor'})` : 'Counselor'}
                                    </span>
                                )}
                                <div className={`rounded-2xl p-4 shadow-sm ${message.sender === 'system'
                                    ? 'bg-gray-100 text-gray-500 text-xs px-4 py-2 rounded-full max-w-[90%] text-center'
                                    : message.sender === 'student'
                                        ? 'max-w-[75%] bg-primary text-white rounded-br-sm'
                                        : 'max-w-[75%] bg-card border border-gray-100 text-gray-800 rounded-bl-sm'
                                    }`}>
                                    <p className="text-[15px] leading-relaxed">{message.text}</p>
                                    {message.sender !== 'system' && (
                                        <div className={`flex items-center mt-1 ${message.sender === 'student' ? 'justify-end text-blue-100' : 'justify-start text-gray-400'}`}>
                                            <span className="text-[10px] block mt-0.5">
                                                {formatTimestamp(message.createdAt)}
                                            </span>
                                            {message.sender === 'student' && (
                                                <CheckCheck size={14} className={`ml-1 mt-0.5 ${message.read ? 'text-[#34B7F1] drop-shadow-sm' : 'text-blue-200 opacity-80'}`} />
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                        <div ref={messagesEndRef} />
                    </div>
                )}
            </main>

            <footer className="bg-card border-t border-gray-100 p-4 sticky bottom-0">
                <form onSubmit={handleSend} className="max-w-4xl mx-auto flex items-center space-x-3">
                    <input
                        type="text"
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder="Message your counselor..."
                        disabled={!isInputEnabled}
                        className="flex-1 bg-background border border-gray-200 text-gray-800 px-5 py-3 rounded-full focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white transition-all text-[15px] disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed"
                    />
                    <button
                        type="submit"
                        disabled={!input.trim() || !isInputEnabled}
                        className="bg-primary text-white p-3 rounded-full hover:bg-secondary hover:text-primary disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-lg shadow-primary/20 flex-shrink-0"
                    >
                        <Send size={20} className="ml-1" />
                    </button>
                </form>
                
            </footer>
        </div>
    );
};

export default ChatCounselor;