import React, { useEffect, useState, useMemo } from 'react';
import { View, Text, FlatList, StyleSheet, TouchableOpacity, ActivityIndicator, RefreshControl, Alert, Platform, ToastAndroid } from 'react-native';
import { Theme } from '../constants/theme';
import axios from 'axios';
import { getDatabase } from '../database/db';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { io } from 'socket.io-client';
import { Users, CheckCircle2, RotateCcw, Target, Play, Square } from 'lucide-react-native';
import * as Location from 'expo-location';
import { Config } from '../constants/Config';
import { SyncService } from '../services/SyncService';

const API_URL = Config.API_URL;

export const RoutesScreen = ({ user, navigation, onLogout }: { user: any, navigation: any, onLogout: () => void }) => {
  const [routes, setRoutes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [journeyStatus, setJourneyStatus] = useState<'STARTED' | 'NONE'>('NONE');

  useEffect(() => {
    const checkJourney = async () => {
      const status = await AsyncStorage.getItem(`journey_active_${user?.id}`);
      setJourneyStatus(status === 'STARTED' ? 'STARTED' : 'NONE');
    };
    checkJourney();
  }, [user]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      fetchRoutes(true);
    });
    return unsubscribe;
  }, [navigation]);

  const stats = useMemo(() => {
    let total = 0, actual = 0, faltan = 0, reprogramar = 0;
    for (const route of routes) {
      if (!route.clients) continue;
      for (const c of route.clients) {
        total++;
        const s = (c.status || '').toUpperCase();
        if (s === 'VISITADO') actual++;
        else if (s === 'REPROGRAMAR') reprogramar++;
        else faltan++;
      }
    }
    return { total, actual, faltan, reprogramar };
  }, [routes]);

  useEffect(() => {
    const socket = io(API_URL);
    if (user?.id) {
       socket.on(`route_updated_${user.id}`, () => fetchRoutes(true));
    }
    fetchRoutes();
    return () => { socket.disconnect(); };
  }, []);

  const fetchRoutes = async (isRefreshing = false) => {
    if (isRefreshing) setRefreshing(true);
    else setLoading(true);

    try {
      const token = await AsyncStorage.getItem('user_token');
      if (!token) throw new Error('No hay sesión activa');

      const response = await axios.get(`${API_URL}/routes/worker`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      const remoteRoutes = response.data;
      setRoutes(remoteRoutes);

      const db = await getDatabase();
      try {
        await db.runAsync('DELETE FROM local_routes');
        await db.runAsync('DELETE FROM local_clients');
        
        for (const route of remoteRoutes) {
          await db.runAsync(
            'INSERT OR REPLACE INTO local_routes (id, name, assigned_date, status) VALUES (?, ?, ?, ?)',
            [route.id, route.name, route.assigned_date, route.status]
          );
          if (route.clients?.length > 0) {
            for (const client of route.clients) {
              const lat = client.location?.coordinates ? client.location.coordinates[1] : 0;
              const lng = client.location?.coordinates ? client.location.coordinates[0] : 0;
              await db.runAsync(
                'INSERT OR REPLACE INTO local_clients (id, route_id, name, address, lat, lng, visit_order, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [client.id, route.id, client.name, client.address, lat, lng, client.visit_order || 0, client.status || 'PROGRAMADO']
              );
            }
          }
        }

      } catch (dbError) {
        console.error('SQLite Sync Error:', dbError);
      }
    } catch (error: any) {
      if (error?.response?.status === 401) {
        Alert.alert('Sesión Expirada', 'Inicia sesión nuevamente.', [{ text: 'OK', onPress: onLogout }]);
        return;
      }
      const db = await getDatabase();
      const localRoutes = await db.getAllAsync('SELECT * FROM local_routes');
      setRoutes(localRoutes as any[]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };
  
  const handleJourneyAction = async (type: 'start_day' | 'end_day') => {
    const actionLabel = type === 'start_day' ? 'INICIAR' : 'FINALIZAR';
    Alert.alert(
      `¿${actionLabel} JORNADA?`,
      `¿Estás seguro de que deseas ${actionLabel.toLowerCase()} tu jornada laboral ahora?`,
      [
        { text: 'No', style: 'cancel' },
        { text: 'Sí, Confirmar', style: 'default', onPress: () => processJourney(type) }
      ]
    );
  };

  const processJourney = async (type: 'start_day' | 'end_day') => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
          Alert.alert('Permiso Denegado', 'Se requiere GPS para registrar la jornada.');
          return;
      }

      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const payload = {
          type,
          location: {
            lat: loc.coords.latitude,
            lng: loc.coords.longitude,
          },
          event_timestamp: new Date().toISOString()
      };

      await SyncService.queueReport('time_log', payload);
      
      const successMsg = type === 'start_day' ? '¡Jornada iniciada!' : 'Jornada finalizada.';
      
      if (type === 'start_day') {
        await AsyncStorage.setItem(`journey_active_${user?.id}`, 'STARTED');
        setJourneyStatus('STARTED');
      } else {
        await AsyncStorage.removeItem(`journey_active_${user?.id}`);
        setJourneyStatus('NONE');
      }

      if (Platform.OS === 'android') {
          ToastAndroid.show(successMsg, ToastAndroid.SHORT);
      } else {
          Alert.alert('Éxito', successMsg);
      }
    } catch (e) {
      Alert.alert('Error', 'No se pudo registrar la jornada.');
    }
  };

  const renderItem = ({ item }: { item: any }) => {
    const clientCount = item.clients?.length || 0;
    const visited = item.clients?.filter((c: any) => 
      ['VISITADO', 'COMPLETADO', 'FINALIZADO'].includes(c.status?.toUpperCase())
    ).length || 0;


    return (
      <TouchableOpacity
        style={[styles.routeCard, journeyStatus === 'NONE' && { opacity: 0.5 }]}
        onPress={() => {
          if (journeyStatus === 'NONE') {
            Alert.alert('Jornada no iniciada', 'Debes iniciar tu jornada para gestionar rutas.');
            return;
          }
          navigation.navigate('ClientDetail', { routeId: item.id });
        }}
      >
        <View style={styles.cardHeader}>
          <Text style={styles.routeName}>{item.name}</Text>
          <View style={[styles.badge, {
            backgroundColor: item.status === 'completado' ? Theme.colors.success : (item.status === 'en_progreso' ? Theme.colors.primary : Theme.colors.warning)
          }]}>
            <Text style={styles.badgeText}>{(item.status || 'planeado').toUpperCase()}</Text>
          </View>
        </View>
        <Text style={styles.routeDate}>{item.assigned_date}</Text>
        <View style={styles.progressRow}>
          <View style={styles.progressBarBg}>
            <View style={[styles.progressBarFill, { width: clientCount > 0 ? `${(visited / clientCount) * 100}%` : '0%' }]} />
          </View>
          <Text style={styles.progressText}>{visited}/{clientCount}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 20 }}>
        <Text style={styles.title}>Mis Rutas</Text>
        <TouchableOpacity onPress={onLogout}>
          <Text style={{ color: Theme.colors.error, fontWeight: 'bold', fontSize: 13 }}>Salir</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.journeyControl}>
        <View style={{ flex: 1 }}>
          <Text style={styles.journeyTitle}>Control de Jornada</Text>
          <Text style={styles.journeySub}>Registra tu inicio y fin de labores</Text>
        </View>
        <View style={styles.journeyBtns}>
          <TouchableOpacity 
            style={[styles.journeyBtn, { backgroundColor: Theme.colors.success }, journeyStatus === 'STARTED' && styles.disabledBtn]} 
            onPress={() => handleJourneyAction('start_day')}
            disabled={journeyStatus === 'STARTED'}
          >
            <Play size={16} color="#fff" />
            <Text style={styles.journeyBtnText}>INICIAR</Text>
          </TouchableOpacity>
          <TouchableOpacity 
            style={[styles.journeyBtn, { backgroundColor: Theme.colors.error }, journeyStatus === 'NONE' && styles.disabledBtn]} 
            onPress={() => handleJourneyAction('end_day')}
            disabled={journeyStatus === 'NONE'}
          >
            <Square size={14} color="#fff" />
            <Text style={styles.journeyBtnText}>FINALIZAR</Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator size="large" color={Theme.colors.primary} style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          data={routes}
          keyExtractor={(item) => item.id.toString()}
          renderItem={renderItem}
          contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => fetchRoutes(true)} tintColor={Theme.colors.primary} />
          }
          ListEmptyComponent={
            <Text style={styles.emptyText}>No tienes rutas asignadas.</Text>
          }
        />
      )}

      <View style={styles.statsFooter}>
        <View style={styles.statItem}>
          <Users size={16} color={Theme.colors.primary} />
          <Text style={styles.statValue}>{stats.total}</Text>
          <Text style={styles.statLabel}>Total</Text>
        </View>
        <View style={styles.statItem}>
          <CheckCircle2 size={16} color={Theme.colors.success} />
          <Text style={styles.statValue}>{stats.actual}</Text>
          <Text style={styles.statLabel}>Actual</Text>
        </View>
        <View style={styles.statItem}>
          <Target size={16} color={Theme.colors.warning} />
          <Text style={styles.statValue}>{stats.faltan}</Text>
          <Text style={styles.statLabel}>Faltan</Text>
        </View>
        <View style={styles.statItem}>
          <RotateCcw size={16} color={Theme.colors.error} />
          <Text style={styles.statValue}>{stats.reprogramar}</Text>
          <Text style={styles.statLabel}>Reprog.</Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Theme.colors.background },
  title: { fontSize: 24, fontWeight: 'bold', color: Theme.colors.text },
  journeyControl: {
    backgroundColor: Theme.colors.surface,
    margin: 16,
    padding: 16,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Theme.colors.border,
  },
  journeyTitle: { fontSize: 15, fontWeight: 'bold', color: Theme.colors.text },
  journeySub: { fontSize: 11, color: Theme.colors.textMuted },
  journeyBtns: { flexDirection: 'row', gap: 8 },
  journeyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  journeyBtnText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
  disabledBtn: { opacity: 0.3 },
  routeCard: {
    backgroundColor: Theme.colors.surface,
    padding: 16,
    borderRadius: 16,
    marginBottom: 12,
    borderLeftWidth: 4,
    borderLeftColor: Theme.colors.primary,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  routeName: { fontSize: 17, fontWeight: 'bold', color: Theme.colors.text },
  routeDate: { color: Theme.colors.textMuted, marginTop: 4, fontSize: 13 },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  badgeText: { fontSize: 9, fontWeight: '900', color: '#1B1B1F' },
  progressRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12, gap: 10 },
  progressBarBg: { flex: 1, height: 6, backgroundColor: Theme.colors.border, borderRadius: 3, overflow: 'hidden' },
  progressBarFill: { height: '100%', backgroundColor: Theme.colors.success, borderRadius: 3 },
  progressText: { fontSize: 12, fontWeight: 'bold', color: Theme.colors.textMuted },
  emptyText: { color: Theme.colors.textMuted, textAlign: 'center', marginTop: 50 },
  statsFooter: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    backgroundColor: Theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: Theme.colors.border,
    paddingVertical: 18,
    paddingHorizontal: 10,
    justifyContent: 'space-around',
    elevation: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -10 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    zIndex: 100,
  },
  statItem: { alignItems: 'center', gap: 4 },
  statValue: { fontSize: 20, fontWeight: '900', color: Theme.colors.text },
  statLabel: { fontSize: 9, color: Theme.colors.textMuted, fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: 0.5 },
});
