// apiService.ts - Add this to your React project's src/services folder

const API_BASE_URL = process.env.VITE_API_URL || 'http://localhost:3001/api';

// Types
export interface User {
  id: number;
  username: string;
  role: string;
}

export interface LoginResponse {
  token: string;
  user: User;
}

export interface InventoryItem {
  id?: number;
  name: string;
  sku: string;
  description?: string;
  quantity: number;
  price?: number;
  category?: string;
  location?: string;
  minimum_stock: number;
  created_at?: string;
  updated_at?: string;
}

export interface Transaction {
  id: number;
  item_id: number;
  type: 'in' | 'out' | 'adjustment';
  quantity: number;
  reason?: string;
  user_id: number;
  created_at: string;
  item_name?: string;
  sku?: string;
  username?: string;
}

export interface DashboardStats {
  totalItems: number;
  lowStock: number;
  totalValue: number;
  recentTransactions: number;
}

class ApiService {
  private token: string | null = null;

  constructor() {
    // Load token from localStorage on initialization
    this.token = localStorage.getItem('auth_token');
  }

  private getAuthHeaders() {
    return {
      'Content-Type': 'application/json',
      ...(this.token && { Authorization: `Bearer ${this.token}` }),
    };
  }

  private async handleResponse(response: Response) {
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Network error' }));
      throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
    }
    return response.json();
  }

  // Authentication
  async login(username: string, password: string): Promise<LoginResponse> {
    const response = await fetch(`${API_BASE_URL}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });

    const data = await this.handleResponse(response);
    
    // Store token
    this.token = data.token;
    localStorage.setItem('auth_token', data.token);
    
    return data;
  }

  logout() {
    this.token = null;
    localStorage.removeItem('auth_token');
  }

  isAuthenticated(): boolean {
    return !!this.token;
  }

  // Inventory Management
  async getInventory(params?: {
    search?: string;
    category?: string;
    lowStock?: boolean;
  }): Promise<InventoryItem[]> {
    const queryParams = new URLSearchParams();
    if (params?.search) queryParams.append('search', params.search);
    if (params?.category) queryParams.append('category', params.category);
    if (params?.lowStock) queryParams.append('lowStock', 'true');

    const url = `${API_BASE_URL}/inventory${queryParams.toString() ? `?${queryParams}` : ''}`;
    
    const response = await fetch(url, {
      headers: this.getAuthHeaders(),
    });

    return this.handleResponse(response);
  }

  async createInventoryItem(item: Omit<InventoryItem, 'id' | 'created_at' | 'updated_at'>): Promise<{ id: number; message: string }> {
    const response = await fetch(`${API_BASE_URL}/inventory`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify(item),
    });

    return this.handleResponse(response);
  }

  async updateInventoryItem(id: number, item: Omit<InventoryItem, 'id' | 'created_at' | 'updated_at'>): Promise<{ message: string }> {
    const response = await fetch(`${API_BASE_URL}/inventory/${id}`, {
      method: 'PUT',
      headers: this.getAuthHeaders(),
      body: JSON.stringify(item),
    });

    return this.handleResponse(response);
  }

  async deleteInventoryItem(id: number): Promise<{ message: string }> {
    const response = await fetch(`${API_BASE_URL}/inventory/${id}`, {
      method: 'DELETE',
      headers: this.getAuthHeaders(),
    });

    return this.handleResponse(response);
  }

  // Stock Adjustments
  async adjustStock(id: number, quantity: number, reason?: string): Promise<{ message: string; newQuantity: number; adjustment: number }> {
    const response = await fetch(`${API_BASE_URL}/inventory/${id}/adjust`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify({ quantity, reason }),
    });

    return this.handleResponse(response);
  }

  // Transactions
  async getTransactions(params?: {
    item_id?: number;
    limit?: number;
  }): Promise<Transaction[]> {
    const queryParams = new URLSearchParams();
    if (params?.item_id) queryParams.append('item_id', params.item_id.toString());
    if (params?.limit) queryParams.append('limit', params.limit.toString());

    const url = `${API_BASE_URL}/transactions${queryParams.toString() ? `?${queryParams}` : ''}`;
    
    const response = await fetch(url, {
      headers: this.getAuthHeaders(),
    });

    return this.handleResponse(response);
  }

  // Dashboard
  async getDashboardStats(): Promise<DashboardStats> {
    const response = await fetch(`${API_BASE_URL}/dashboard`, {
      headers: this.getAuthHeaders(),
    });

    return this.handleResponse(response);
  }

  // Health Check
  async healthCheck(): Promise<{ status: string; timestamp: string }> {
    const response = await fetch(`${API_BASE_URL}/health`);
    return this.handleResponse(response);
  }
}

// Create and export a singleton instance
export const apiService = new ApiService();

// React hooks for easier integration
export const useApi = () => {
  return {
    login: apiService.login.bind(apiService),
    logout: apiService.logout.bind(apiService),
    isAuthenticated: apiService.isAuthenticated.bind(apiService),
    getInventory: apiService.getInventory.bind(apiService),
    createInventoryItem: apiService.createInventoryItem.bind(apiService),
    updateInventoryItem: apiService.updateInventoryItem.bind(apiService),
    deleteInventoryItem: apiService.deleteInventoryItem.bind(apiService),
    adjustStock: apiService.adjustStock.bind(apiService),
    getTransactions: apiService.getTransactions.bind(apiService),
    getDashboardStats: apiService.getDashboardStats.bind(apiService),
    healthCheck: apiService.healthCheck.bind(apiService),
  };
};