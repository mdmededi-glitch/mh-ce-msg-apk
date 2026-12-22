
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  SafeAreaView,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  AppState,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

// SUPABASE SETTINGS
const SUPABASE_URL = 'https://afhfwbkuweftxszsnioa.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_DtAAxhTn_JSyIdNqSEnt2Q_WZHMRspX';

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  }
);

export default function App() {
  const [session, setSession] = useState(null);
  const [starting, setStarting] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignup, setIsSignup] = useState(false);
  const [busy, setBusy] = useState(false);

  const [profile, setProfile] = useState(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');

  const [screen, setScreen] = useState('chats');
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [openingUserId, setOpeningUserId] = useState(null);

  const [conversations, setConversations] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [activeConversation, setActiveConversation] = useState(null);

  const [messages, setMessages] = useState([]);
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // RESTORE LOGIN SESSION
  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;

      if (error) Alert.alert('Session error', error.message);

      setSession(data?.session || null);
      setStarting(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, newSession) => {
        if (mounted) setSession(newSession);
      }
    );

    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
      appState.remove();
    };
  }, []);

  // LOAD PROFILE AFTER LOGIN
  useEffect(() => {
    if (!session?.user?.id) {
      setProfile(null);
      setConversations([]);
      setActiveConversation(null);
      setMessages([]);
      return;
    }

    loadProfile();
  }, [session?.user?.id]);

  const loadProfile = async () => {
    setProfileLoading(true);

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, username, display_name, avatar_url')
        .eq('id', session.user.id)
        .maybeSingle();

      if (error) throw error;

      setProfile(data || null);

      if (data) {
        setUsername(data.username || '');
        setDisplayName(data.display_name || '');
        await loadConversations();
      }
    } catch (error) {
      Alert.alert('Profile error', error.message);
    } finally {
      setProfileLoading(false);
    }
  };

  // SAVE PROFILE
  const saveProfile = async () => {
    const cleanUsername = username.trim().replace(/^@/, '');
    const cleanName = displayName.trim();

    if (!cleanUsername || !cleanName) {
      Alert.alert('Missing information', 'Enter your name and username.');
      return;
    }

    if (cleanUsername.length < 3) {
      Alert.alert('Username too short', 'Use at least 3 characters.');
      return;
    }

    setBusy(true);

    try {
      const { data, error } = await supabase
        .from('profiles')
        .upsert(
          {
            id: session.user.id,
            username: cleanUsername,
            display_name: cleanName,
          },
          { onConflict: 'id' }
        )
        .select('id, username, display_name, avatar_url')
        .single();

      if (error) throw error;

      setProfile(data);
      setScreen('chats');
      await loadConversations();

      Alert.alert('Success', 'Your Chatenger profile is saved.');
    } catch (error) {
      Alert.alert('Could not save profile', error.message);
    } finally {
      setBusy(false);
    }
  };

  // LOAD CONVERSATION LIST
  const loadConversations = async () => {
    if (!session?.user?.id) return;

    try {
      const { data: memberships, error: memberError } = await supabase
        .from('conversation_members')
        .select('conversation_id')
        .eq('user_id', session.user.id);

      if (memberError) throw memberError;

      const ids = (memberships || []).map(
        (item) => item.conversation_id
      );

      if (ids.length === 0) {
        setConversations([]);
        return;
      }

      const { data, error } = await supabase
        .from('conversations')
        .select('id, title, is_group, created_at')
        .in('id', ids)
        .order('created_at', { ascending: false });

      if (error) throw error;

      setConversations(data || []);
    } catch (error) {
      Alert.alert('Conversation loading error', error.message);
    }
  };

  // SEARCH BY USERNAME
  const searchUsers = async () => {
    const query = searchText.trim().replace(/^@/, '');

    if (!query) {
      setSearchResults([]);
      Alert.alert('Search', 'Enter a username first.');
      return;
    }

    setSearching(true);

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, username, display_name, avatar_url')
        .ilike('username', `%${query}%`)
        .neq('id', session.user.id)
        .limit(30);

      if (error) throw error;

      setSearchResults(data || []);

      if (!data || data.length === 0) {
        Alert.alert('No results', 'No other users matched that username.');
      }
    } catch (error) {
      Alert.alert('Search error', error.message);
    } finally {
      setSearching(false);
    }
  };

  // FIND OR CREATE PRIVATE CHAT
  const handleStartChat = async (person) => {
    if (openingUserId) return;

    setOpeningUserId(person.id);

    try {
      // Get current user's conversation memberships.
      const { data: myMemberships, error: myError } = await supabase
        .from('conversation_members')
        .select('conversation_id')
        .eq('user_id', session.user.id);

      if (myError) throw myError;

      // Get selected person's conversation memberships.
      const { data: theirMemberships, error: theirError } = await supabase
        .from('conversation_members')
        .select('conversation_id')
        .eq('user_id', person.id);

      if (theirError) throw theirError;

      // Find conversations shared by both users.
      const myIds = new Set(
        (myMemberships || []).map(
          (item) => item.conversation_id
        )
      );

      const commonIds = (theirMemberships || [])
        .map((item) => item.conversation_id)
        .filter((id) => myIds.has(id));

      let conversation = null;

      // Reuse the newest existing private conversation.
      if (commonIds.length > 0) {
        const { data, error } = await supabase
          .from('conversations')
          .select('id, title, is_group, created_at')
          .in('id', commonIds)
          .eq('is_group', false)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (error) throw error;

        conversation = data;
      }

      // Create a conversation only if none exists.
      if (!conversation) {
        const { data, error } = await supabase
          .from('conversations')
          .insert({
            title: person.display_name || person.username || 'Chat',
            is_group: false,
            created_by: session.user.id,
          })
          .select('id, title, is_group, created_at')
          .single();

        if (error) throw error;

        conversation = data;

        // Add both members to the new conversation.
        const { error: memberError } = await supabase
          .from('conversation_members')
          .insert([
            {
              conversation_id: conversation.id,
              user_id: session.user.id,
            },
            {
              conversation_id: conversation.id,
              user_id: person.id,
            },
          ]);

        if (memberError) throw memberError;
      }

      // Open the existing or newly created conversation.
      setActiveConversation(conversation);
      setMessages([]);
      setScreen('chat');

      await loadMessages(conversation.id);
      await loadConversations();

    } catch (error) {
      Alert.alert(
        'Could not open chat',
        error.message || 'An unexpected error occurred.'
      );
    } finally {
      setOpeningUserId(null);
    }
  };

  // LOAD MESSAGES
  const loadMessages = async (conversationId) => {
    setLoadingMessages(true);

    try {
      const { data, error } = await supabase
        .from('messages')
        .select('id, conversation_id, sender_id, content, created_at')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true });

      if (error) throw error;

      setMessages(data || []);
    } catch (error) {
      Alert.alert('Message loading error', error.message);
    } finally {
      setLoadingMessages(false);
    }
  };

  // REAL-TIME MESSAGE RECEIVING
  useEffect(() => {
    if (!activeConversation?.id) return;

    const channel = supabase
      .channel('chat-' + activeConversation.id)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${activeConversation.id}`,
        },
        (payload) => {
          setMessages((current) => {
            if (current.some((m) => m.id === payload.new.id)) {
              return current;
            }

            return [...current, payload.new];
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeConversation?.id]);

  // SEND MESSAGE
  const sendMessage = async () => {
    const content = messageText.trim();

    if (!content || !activeConversation || sending) return;

    setSending(true);
    setMessageText('');

    try {
      const { data, error } = await supabase
        .from('messages')
        .insert({
          conversation_id: activeConversation.id,
          sender_id: session.user.id,
          content,
        })
        .select('id, conversation_id, sender_id, content, created_at')
        .single();

      if (error) throw error;

      setMessages((current) => {
        if (current.some((m) => m.id === data.id)) {
          return current;
        }

        return [...current, data];
      });
    } catch (error) {
      setMessageText(content);
      Alert.alert('Message not sent', error.message);
    } finally {
      setSending(false);
    }
  };

  // LOG OUT
  const signOut = async () => {
    const { error } = await supabase.auth.signOut();

    if (error) Alert.alert('Logout error', error.message);
  };

  // INITIAL LOADING
  if (starting || (session && profileLoading)) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#16834A" />
        <Text style={styles.loadingText}>Loading Chatenger...</Text>
      </SafeAreaView>
    );
  }

  // LOGIN AND SIGNUP
  if (!session) {
    return (
      <SafeAreaView style={styles.container}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.authBox}>
            <View style={styles.logo}>
              <Text style={styles.logoText}>C</Text>
            </View>

            <Text style={styles.appTitle}>Chatenger</Text>
            <Text style={styles.subtitle}>
              Connect with people. Share your moments.
            </Text>

            <Text style={styles.heading}>
              {isSignup ? 'Create account' : 'Welcome back'}
            </Text>

            <TextInput
              style={styles.input}
              placeholder="Email address"
              placeholderTextColor="#888"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
            />

            <TextInput
              style={styles.input}
              placeholder="Password"
              placeholderTextColor="#888"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
            />

            <TouchableOpacity
              style={styles.primaryButton}
              disabled={busy}
              onPress={async () => {
                if (!email.trim() || !password) {
                  Alert.alert('Required', 'Enter email and password.');
                  return;
                }

                setBusy(true);

                try {
                  if (isSignup) {
                    const { data, error } = await supabase.auth.signUp({
                      email: email.trim(),
                      password,
                    });

                    if (error) throw error;

                    if (data.session) {
                      setSession(data.session);
                    } else {
                      Alert.alert(
                        'Account created',
                        'Check your email if confirmation is required.'
                      );

                      setIsSignup(false);
                    }
                  } else {
                    const { data, error } =
                      await supabase.auth.signInWithPassword({
                        email: email.trim(),
                        password,
                      });

                    if (error) throw error;

                    setSession(data.session);
                  }
                } catch (error) {
                  Alert.alert('Login error', error.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryButtonText}>
                  {isSignup ? 'Create account' : 'Log in'}
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.switchButton}
              onPress={() => setIsSignup(!isSignup)}
            >
              <Text style={styles.switchText}>
                {isSignup
                  ? 'Already registered? Log in'
                  : 'New here? Create an account'}
              </Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // PROFILE SETUP OR EDIT
  if (!profile || screen === 'editProfile') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>
            {profile ? 'Edit profile' : 'Your Chatenger profile'}
          </Text>
        </View>

        <View style={styles.content}>
          <Text style={styles.subtitle}>
            Choose a display name and username so people can find you.
          </Text>

          <Text style={styles.fieldLabel}>Display name</Text>

          <TextInput
            style={styles.input}
            placeholder="Your name"
            placeholderTextColor="#888"
            value={displayName}
            onChangeText={setDisplayName}
          />

          <Text style={styles.fieldLabel}>Username</Text>

          <TextInput
            style={styles.input}
            placeholder="Choose a username"
            placeholderTextColor="#888"
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
          />

          <Text style={styles.hint}>
            Usernames do not have to be unique. Other people can use the same username.
          </Text>

          <TouchableOpacity
            style={styles.primaryButton}
            disabled={busy}
            onPress={saveProfile}
          >
            {busy ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryButtonText}>Save profile</Text>
            )}
          </TouchableOpacity>

          {profile && (
            <TouchableOpacity
              style={styles.switchButton}
              onPress={() => setScreen('account')}
            >
              <Text style={styles.switchText}>Cancel</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.switchButton}
            onPress={signOut}
          >
            <Text style={styles.switchText}>Log out</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // CHAT SCREEN
  if (screen === 'chat' && activeConversation) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => {
              setScreen('chats');
              setActiveConversation(null);
              setMessages([]);
              loadConversations();
            }}
          >
            <Text style={styles.backText}>‹ Back</Text>
          </TouchableOpacity>

          <Text style={styles.headerTitle} numberOfLines={1}>
            {activeConversation.title || 'Chat'}
          </Text>
        </View>

        {loadingMessages ? (
          <View style={styles.center}>
            <ActivityIndicator color="#16834A" size="large" />
          </View>
        ) : (
          <FlatList
            style={styles.messageList}
            data={messages}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.messageContent}
            renderItem={({ item }) => {
              const mine = item.sender_id === session.user.id;

              return (
                <View
                  style={[
                    styles.messageBubble,
                    mine ? styles.myMessage : styles.theirMessage,
                  ]}
                >
                  <Text
                    style={
                      mine ? styles.myMessageText : styles.theirMessageText
                    }
                  >
                    {item.content}
                  </Text>

                  <Text style={styles.messageTime}>
                    {new Date(item.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>
                </View>
              );
            }}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                No messages yet. Say hello!
              </Text>
            }
          />
        )}

        <View style={styles.messageInputRow}>
          <TextInput
            style={styles.messageInput}
            placeholder="Write a message..."
            placeholderTextColor="#888"
            value={messageText}
            onChangeText={setMessageText}
            multiline
          />

          <TouchableOpacity
            style={styles.sendButton}
            onPress={sendMessage}
            disabled={sending}
          >
            {sending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.sendButtonText}>Send</Text>
            )}
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // SEARCH SCREEN
  if (screen === 'search') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => setScreen('chats')}>
            <Text style={styles.backText}>‹ Back</Text>
          </TouchableOpacity>

          <Text style={styles.headerTitle}>Find people</Text>
        </View>

        <View style={styles.content}>
          <TextInput
            style={styles.input}
            placeholder="Search by username"
            placeholderTextColor="#888"
            value={searchText}
            onChangeText={setSearchText}
            autoCapitalize="none"
            onSubmitEditing={searchUsers}
          />

          <TouchableOpacity
            style={styles.primaryButton}
            onPress={searchUsers}
            disabled={searching}
          >
            {searching ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryButtonText}>Search</Text>
            )}
          </TouchableOpacity>

          <FlatList
            data={searchResults}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              const isOpening = openingUserId === item.id;

              return (
                <TouchableOpacity
                  activeOpacity={0.65}
                  style={styles.personRow}
                  disabled={!!openingUserId}
                  onPress={() => handleStartChat(item)}
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>
                      {(item.display_name || item.username || '?')
                        .charAt(0)
                        .toUpperCase()}
                    </Text>
                  </View>

                  <View style={styles.personInfo}>
                    <Text style={styles.personName}>
                      {item.display_name || 'Chatenger user'}
                    </Text>

                    <Text style={styles.personUsername}>
                      @{item.username || 'no-username'}
                    </Text>
                  </View>

                  {isOpening ? (
                    <View style={styles.openingBox}>
                      <ActivityIndicator size="small" color="#16834A" />
                      <Text style={styles.openingText}>Opening...</Text>
                    </View>
                  ) : (
                    <Text style={styles.openChatText}>Chat ›</Text>
                  )}
                </TouchableOpacity>
              );
            }}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                Search for another user by username.
              </Text>
            }
          />
        </View>
      </SafeAreaView>
    );
  }

  // ACCOUNT SCREEN
  if (screen === 'account') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>My account</Text>
        </View>

        <View style={styles.content}>
          <View style={styles.accountAvatar}>
            <Text style={styles.accountAvatarText}>
              {(profile.display_name || 'C').charAt(0).toUpperCase()}
            </Text>
          </View>

          <Text style={styles.accountName}>
            {profile.display_name}
          </Text>

          <Text style={styles.personUsername}>
            @{profile.username}
          </Text>

          <Text style={styles.accountEmail}>
            {session.user.email}
          </Text>

          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => {
              setUsername(profile.username || '');
              setDisplayName(profile.display_name || '');
              setScreen('editProfile');
            }}
          >
            <Text style={styles.secondaryButtonText}>Edit profile</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.logoutButton}
            onPress={signOut}
          >
            <Text style={styles.primaryButtonText}>Log out</Text>
          </TouchableOpacity>
        </View>

        <BottomNav screen={screen} setScreen={setScreen} />
      </SafeAreaView>
    );
  }

  // MAIN CHATS SCREEN
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerLogo}>
          <Text style={styles.headerLogoText}>C</Text>
        </View>

        <Text style={styles.headerTitle}>Chatenger</Text>

        <TouchableOpacity
          onPress={async () => {
            setRefreshing(true);
            await loadConversations();
            setRefreshing(false);
          }}
        >
          <Text style={styles.refreshText}>↻</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.content}>
        <Text style={styles.sectionTitle}>Messages</Text>

        <FlatList
          data={conversations}
          keyExtractor={(item) => item.id}
          onRefresh={async () => {
            setRefreshing(true);
            await loadConversations();
            setRefreshing(false);
          }}
          refreshing={refreshing}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.personRow}
              onPress={() => {
                setActiveConversation(item);
                setMessages([]);
                setScreen('chat');
                loadMessages(item.id);
              }}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {(item.title || 'C').charAt(0).toUpperCase()}
                </Text>
              </View>

              <View style={styles.personInfo}>
                <Text style={styles.personName}>
                  {item.title || 'Conversation'}
                </Text>

                <Text style={styles.personUsername}>
                  {item.is_group
                    ? 'Group conversation'
                    : 'Private conversation'}
                </Text>
              </View>

              <Text style={styles.openChatText}>›</Text>
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyTitle}>No conversations yet</Text>

              <Text style={styles.emptyText}>
                Find someone and start your first conversation.
              </Text>
            </View>
          }
        />
      </View>

      <BottomNav screen={screen} setScreen={setScreen} />
    </SafeAreaView>
  );
}

function BottomNav({ screen, setScreen }) {
  return (
    <View style={styles.bottomNav}>
      <TouchableOpacity onPress={() => setScreen('chats')}>
        <Text style={screen === 'chats' ? styles.navActive : styles.navText}>
          Chats
        </Text>
      </TouchableOpacity>

      <TouchableOpacity onPress={() => setScreen('search')}>
        <Text style={screen === 'search' ? styles.navActive : styles.navText}>
          Search
        </Text>
      </TouchableOpacity>

      <TouchableOpacity onPress={() => setScreen('account')}>
        <Text style={screen === 'account' ? styles.navActive : styles.navText}>
          Account
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: '#F5F8F5' },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F5F8F5',
  },
  loadingText: { marginTop: 12, color: '#16834A' },

  authBox: { flex: 1, justifyContent: 'center', padding: 25 },
  logo: {
    width: 85,
    height: 85,
    borderRadius: 22,
    backgroundColor: '#16834A',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  logoText: { color: '#E32636', fontSize: 65, fontWeight: 'bold' },
  appTitle: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#16834A',
    textAlign: 'center',
    marginTop: 15,
  },
  subtitle: {
    color: '#68756B',
    textAlign: 'center',
    marginVertical: 12,
    lineHeight: 21,
  },
  heading: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#183B28',
    marginTop: 28,
    marginBottom: 15,
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE5DD',
    borderRadius: 12,
    padding: 14,
    marginBottom: 13,
    fontSize: 15,
    color: '#183B28',
  },
  primaryButton: {
    backgroundColor: '#16834A',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 5,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 16,
  },
  switchButton: { padding: 18, alignItems: 'center' },
  switchText: { color: '#16834A', fontWeight: '600' },

  header: {
    minHeight: 60,
    backgroundColor: '#16834A',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 12,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: 'bold',
    flex: 1,
  },
  headerLogo: {
    width: 37,
    height: 37,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerLogoText: {
    color: '#E32636',
    fontSize: 29,
    fontWeight: 'bold',
  },
  refreshText: { color: '#FFFFFF', fontSize: 27 },
  backText: { color: '#FFFFFF', fontSize: 17, marginRight: 5 },

  content: { flex: 1, padding: 17 },
  sectionTitle: {
    fontSize: 23,
    fontWeight: 'bold',
    color: '#183B28',
    marginBottom: 15,
  },
  fieldLabel: {
    fontWeight: 'bold',
    color: '#183B28',
    marginBottom: 7,
    marginTop: 12,
  },
  hint: {
    color: '#68756B',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 12,
  },

  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 13,
    borderRadius: 13,
    marginBottom: 10,
  },
  avatar: {
    width: 45,
    height: 45,
    borderRadius: 25,
    backgroundColor: '#DDF0E3',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    color: '#16834A',
    fontSize: 20,
    fontWeight: 'bold',
  },
  personInfo: { flex: 1, marginLeft: 12 },
  personName: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#183B28',
  },
  personUsername: { color: '#758078', marginTop: 3 },
  openChatText: {
    color: '#16834A',
    fontWeight: 'bold',
    fontSize: 17,
  },
  openingBox: { alignItems: 'center', minWidth: 65 },
  openingText: { color: '#16834A', fontSize: 10, marginTop: 3 },

  emptyContainer: { alignItems: 'center', marginTop: 65, padding: 20 },
  emptyTitle: {
    color: '#183B28',
    fontWeight: 'bold',
    fontSize: 18,
    marginBottom: 8,
  },
  emptyText: {
    color: '#78827A',
    textAlign: 'center',
    marginTop: 15,
    lineHeight: 21,
  },

  messageList: { flex: 1 },
  messageContent: { padding: 15, flexGrow: 1 },
  messageBubble: {
    maxWidth: '82%',
    padding: 12,
    borderRadius: 15,
    marginBottom: 10,
  },
  myMessage: {
    alignSelf: 'flex-end',
    backgroundColor: '#16834A',
    borderBottomRightRadius: 4,
  },
  theirMessage: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderBottomLeftRadius: 4,
  },
  myMessageText: { color: '#FFFFFF', fontSize: 15 },
  theirMessageText: { color: '#183B28', fontSize: 15 },
  messageTime: {
    fontSize: 10,
    color: '#DCEBDD',
    textAlign: 'right',
    marginTop: 5,
  },
  messageInputRow: {
    flexDirection: 'row',
    padding: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    gap: 8,
  },
  messageInput: {
    flex: 1,
    backgroundColor: '#F1F5F1',
    borderRadius: 20,
    paddingHorizontal: 15,
    paddingVertical: 10,
    maxHeight: 100,
    color: '#183B28',
  },
  sendButton: {
    backgroundColor: '#16834A',
    paddingVertical: 12,
    paddingHorizontal: 17,
    borderRadius: 20,
  },
  sendButtonText: { color: '#FFFFFF', fontWeight: 'bold' },

  accountAvatar: {
    width: 85,
    height: 85,
    borderRadius: 45,
    backgroundColor: '#DDF0E3',
    justifyContent: 'center',
    alignItems: 'center',
    alignSelf: 'center',
    marginTop: 30,
  },
  accountAvatarText: {
    color: '#16834A',
    fontSize: 38,
    fontWeight: 'bold',
  },
  accountName: {
    color: '#183B28',
    fontSize: 23,
    fontWeight: 'bold',
    textAlign: 'center',
    marginTop: 15,
  },
  accountEmail: {
    color: '#78827A',
    textAlign: 'center',
    marginTop: 15,
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#16834A',
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 30,
  },
  secondaryButtonText: { color: '#16834A', fontWeight: 'bold' },
  logoutButton: {
    backgroundColor: '#B83232',
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 12,
  },

  bottomNav: {
    height: 60,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E9E3',
  },
  navText: { color: '#78827A', fontWeight: '600' },
  navActive: { color: '#16834A', fontWeight: 'bold' },
});
