import React, { useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Users, CalendarDays, Bot } from 'lucide-react';
import CounselorSidebar from '../components/CounselorSidebar';
import SlotCalendar from '../components/SlotCalendar';

const CounselorDashboard = () => {
    const navigate = useNavigate();

    useEffect(() => {
        const user = localStorage.getItem('counselor_currentUser');
        if (!user) {
            navigate('/counselor-login');
            return;
        }
        if (window.location.hash === '#slot-management-section') {
            setTimeout(() => {
                document.getElementById('slot-management-section')?.scrollIntoView({ behavior: 'smooth' });
            }, 100);
        }
    }, [navigate]);

    const user = JSON.parse(localStorage.getItem('counselor_currentUser')) || {};

    const scrollToSlots = (e) => {
        e.preventDefault();
        document.getElementById('slot-management-section')?.scrollIntoView({ behavior: 'smooth' });
    };

    return (
        <div className="flex min-h-screen bg-[#F7F5EE]">
            <CounselorSidebar responsive />

            <main className="flex-1 lg:ml-64 pt-20 lg:pt-8 px-4 sm:px-6 lg:px-10 pb-14">
                <div className="max-w-6xl mx-auto">
                    <header className="mb-8">
                        <h1 className="text-2xl sm:text-3xl font-bold text-[#2E3016] tracking-tight">
                            Welcome back, {user.fullName || user.name || 'Counselor'}!
                        </h1>
                        <p className="text-[#666858] mt-1.5 text-sm sm:text-base">
                            Manage your students, availability schedule, and counseling appointments.
                        </p>
                    </header>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-10">
                        {/* Chat with Students */}
                        <Link to="/counselor-chat" className="block group">
                            <div className="bg-gradient-to-br from-secondary to-[#F4F5EE] rounded-2xl p-6 text-primary shadow-sm transform transition-all duration-300 group-hover:-translate-y-1 group-hover:shadow-md border border-[#D4DAC2] h-full flex flex-col">
                                <div className="bg-primary/10 w-12 h-12 rounded-xl flex items-center justify-center mb-4 text-primary">
                                    <Users size={26} />
                                </div>
                                <h2 className="text-xl font-bold mb-1">Chat with Students</h2>
                                <p className="text-primary/80 mb-4 text-sm font-medium flex-1">View student requests and messages</p>
                                <div className="flex items-center text-xs font-bold bg-primary/10 px-4 py-2 rounded-lg w-max">
                                    View Chats <span className="ml-2">→</span>
                                </div>
                            </div>
                        </Link>

                        {/* Slot Management */}
                        <a href="#slot-management-section" onClick={scrollToSlots} className="block group cursor-pointer">
                            <div className="bg-gradient-to-br from-secondary to-[#F4F5EE] rounded-2xl p-6 text-primary shadow-sm transform transition-all duration-300 group-hover:-translate-y-1 group-hover:shadow-md border border-[#D4DAC2] h-full flex flex-col">
                                <div className="bg-primary/10 w-12 h-12 rounded-xl flex items-center justify-center mb-4 text-primary">
                                    <CalendarDays size={26} />
                                </div>
                                <h2 className="text-xl font-bold mb-1">Slot Management</h2>
                                <p className="text-primary/80 mb-4 text-sm font-medium flex-1">Set availability and review bookings</p>
                                <div className="flex items-center text-xs font-bold bg-primary/10 px-4 py-2 rounded-lg w-max">
                                    Manage Slots <span className="ml-2">→</span>
                                </div>
                            </div>
                        </a>

                        {/* AI Chat Overview */}
                        <Link to="/ai-chat-summary" className="block group">
                            <div className="bg-gradient-to-br from-secondary to-[#F4F5EE] rounded-2xl p-6 text-primary shadow-sm transform transition-all duration-300 group-hover:-translate-y-1 group-hover:shadow-md border border-[#D4DAC2] h-full flex flex-col">
                                <div className="bg-primary/10 w-12 h-12 rounded-xl flex items-center justify-center mb-4 text-primary">
                                    <Bot size={26} />
                                </div>
                                <h2 className="text-xl font-bold mb-1">AI Chat Summary</h2>
                                <p className="text-primary/80 mb-4 text-sm font-medium flex-1">Student AI conversations overview</p>
                                <div className="flex items-center text-xs font-bold bg-primary/10 px-4 py-2 rounded-lg w-max">
                                    View Summary <span className="ml-2">→</span>
                                </div>
                            </div>
                        </Link>
                    </div>

                    <section
                        id="slot-management-section"
                        className="bg-white rounded-3xl p-5 sm:p-7 shadow-sm border border-[#E6E2D3] scroll-mt-8"
                    >
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-6">
                            <div>
                                <h3 className="text-xl sm:text-2xl font-bold text-[#2E3016] flex items-center gap-2.5">
                                    <CalendarDays className="text-[#41431B]" size={24} />
                                    Counselor Availability & Appointments
                                </h3>
                                <p className="text-sm text-[#666858] mt-1">
                                    Publish available time slots, prevent overlaps, and approve or reject booking requests.
                                </p>
                            </div>
                        </div>
                        <SlotCalendar />
                    </section>
                </div>
            </main>
        </div>
    );
};

export default CounselorDashboard;
